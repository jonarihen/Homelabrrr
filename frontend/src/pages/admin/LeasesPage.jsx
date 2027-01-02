import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input } from '../../components/Field.jsx';
import LeaseBadge from '../../components/LeaseBadge.jsx';
import Modal from '../../components/Modal.jsx';
import Page from '../../components/Page.jsx';
import Table from '../../components/Table.jsx';
import When from '../../components/When.jsx';
import { Button, Panel, Row, Rows, Section, TextLink } from '../../components/sections.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { routeNode, vmIdentityKey } from '../../utils/nodeRef.js';

const days = (count) => `${count} ${Number(count) === 1 ? 'day' : 'days'}`;
const place = (lease) => `${lease.node} / ${lease.vmid}`;

// What the badge rounds, exactly, and how often somebody asked for more.
function LeaseState(lease) {
  const until = !lease.exempt && lease.expiresAt;
  const { renewalCount: count } = lease;
  return <>
    <LeaseBadge lease={lease} />
    {(until || count > 0) && <span className="mt-1 block text-xs text-gray-400">{until && <When at={until} exact />}{until && count > 0 && ', '}{count > 0 && `renewed ${count === 1 ? 'once' : `${count} times`}`}</span>}
  </>;
}

/** How long each VM may run, and what a new one gets. */
export default function LeasesPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const [leases, setLeases] = useState(null);
  const [settings, setSettings] = useState({ defaultDays: 30, graceDays: 7 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(''); // what is being done
  const [adjusting, setAdjusting] = useState(null); // the lease

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/admin/leases');
      setLeases(data.leases || []);
      if (data.settings) setSettings(data.settings);
      setError('');
    } catch (err) { setError(err.response?.data?.error || 'The leases could not be loaded. Reload the page to try again.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // `done` says how it ended; the list is loaded again either way.
  const act = async (key, request, done, failed) => {
    setBusy(key);
    try { toast.success(done((await request()).data)); }
    catch (err) { toast.error(err.response?.data?.error || failed); }
    finally { setBusy(''); load(); }
  };

  const check = () => act('check', async () => {
    const answer = await api.post('/admin/leases/sweep');
    if (answer.data.error) throw Object.assign(new Error(), { response: answer });
    return answer;
  }, ({ checked, stopped }) => (checked ? `${checked === 1 ? '1 lease has' : `${checked} leases have`} ended, ${stopped === 1 ? '1 VM was' : `${stopped} VMs were`} shut down.` : 'No other lease has ended.'), 'Could not check the leases. Try again.');

  const addMissing = async () => {
    if (!await confirm({
      title: 'Give every VM a lease?',
      message: `VMs of members that have none yet get one of ${settings.defaultDays > 0 ? `${days(settings.defaultDays)}. When it ends, the VM is shut down unless somebody renews it.` : 'unlimited length.'}`,
      confirmLabel: 'Add leases',
    })) return;
    act('add', () => api.post('/admin/leases/backfill'), ({ created }) => (created ? `${created} ${created === 1 ? 'lease' : 'leases'} added.` : 'Every VM has a lease already.'), 'Could not add the leases. Try again.');
  };

  const path = (lease) => `/admin/leases/${routeNode(lease)}/${lease.vmid}`;
  const renew = (lease) => act(vmIdentityKey(lease), () => api.post(`${path(lease)}/renew`), () => `The lease of ${lease.name} is renewed.`, `Could not renew the lease of ${lease.name}. Try again.`);
  const exempt = (lease) => act(vmIdentityKey(lease), () => api.put(path(lease), { exempt: !lease.exempt }), () => `${lease.name} ${lease.exempt ? 'has a lease again' : 'never expires now'}.`, `Could not change the lease of ${lease.name}. Try again.`);

  const deletable = (leases || []).filter((lease) => lease.reclaimable);
  return (
    <Page
      title="Leases" about="How long each VM may run. When a lease ends the VM is shut down, never deleted."
      actions={<>
        <Button onClick={check} busy={busy === 'check'} disabled={!!busy} title="Shuts down the VMs whose lease has ended. The portal also does this by itself, every few minutes.">Check now</Button>
        <Button onClick={addMissing} busy={busy === 'add'} disabled={!!busy}>Add missing leases</Button>
      </>}
    >
      <ErrorCallout error={error} />

      {deletable.length > 0 && (
        <Section title="Can be deleted" about={`Their lease ended ${days(settings.graceDays)} ago or earlier and nobody renewed it. Delete a VM on its own page, or renew the lease if it is still needed.`}>
          <Rows>
            {deletable.map((lease) => (
              <Row
                key={vmIdentityKey(lease)} title={<TextLink to={`/vm/${routeNode(lease)}/${lease.vmid}/settings`}>{lease.name}</TextLink>}
                about={<><span className="font-mono">{place(lease)}</span>{lease.owner && <span className="ml-3">{lease.owner}</span>}</>}
              >
                <LeaseBadge lease={lease} />
                <Button size="small" disabled={!!busy} busy={busy === vmIdentityKey(lease)} onClick={() => renew(lease)}>Renew</Button>
              </Row>
            ))}
          </Rows>
        </Section>
      )}

      {!leases && !error && <Loading label="Loading the leases…" rows={4} />}
      {leases && (
        <Table
          label="Leases" rows={leases} rowKey={vmIdentityKey} sortBy={{ key: 'expiresAt' }}
          empty={<Empty title="No leases yet">A new VM gets one when it is made. “Add missing leases” gives one to the VMs that are there already.</Empty>}
          columns={[
            { key: 'name', title: 'VM', sort: (lease) => lease.name, render: (lease) => <>{lease.name}{lease.autoStopped && <span className="mt-0.5 block text-xs font-normal text-gray-400">shut down when the lease ended</span>}</> },
            { key: 'vmid', title: 'Node and ID', mono: true, className: 'whitespace-nowrap', sort: (lease) => lease.vmid, render: place },
            { key: 'owner', title: 'Belongs to', sort: (lease) => lease.owner, render: (lease) => lease.owner || 'Nobody' },
            { key: 'expiresAt', title: 'Lease', sort: (lease) => (lease.exempt ? null : lease.expiresAt), render: LeaseState },
          ]}
          actions={(lease) => <>
            <Button size="small" disabled={!!busy} onClick={() => renew(lease)} title="Starts the lease again from today">Renew</Button>
            <Button size="small" disabled={!!busy} onClick={() => setAdjusting(lease)}>Adjust</Button>
            <Button size="small" disabled={!!busy} onClick={() => exempt(lease)} title={lease.exempt ? 'The lease counts again' : 'The VM never expires'}>{lease.exempt ? 'End exemption' : 'Exempt'}</Button>
          </>}
        />
      )}

      <LeaseSettings settings={settings} onSaved={setSettings} />

      {adjusting && <AdjustModal lease={adjusting} path={path(adjusting)} onClose={() => setAdjusting(null)} onSaved={() => { setAdjusting(null); load(); }} />}
    </Page>
  );
}

function LeaseSettings({ settings, onSaved }) {
  const toast = useToast();
  const [changed, setChanged] = useState({}); // what was typed and is not saved yet
  const [saving, setSaving] = useState(false);
  const form = { ...settings, ...changed };
  const number = (key) => ({ value: form[key], onChange: (event) => setChanged((old) => ({ ...old, [key]: event.target.value })) });

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { data } = await api.put('/admin/lease-settings', { defaultDays: parseInt(form.defaultDays, 10) || 0, graceDays: parseInt(form.graceDays, 10) || 0 });
      onSaved(data); setChanged({});
      toast.success('The settings for leases are saved.');
    } catch (err) { toast.error(err.response?.data?.error || 'Could not save the settings. Try again.'); }
    finally { setSaving(false); }
  };

  return (
    <Section title="Settings">
      <Panel>
        <form onSubmit={save} className="space-y-4">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field label="Length of a new lease, in days" hint="0 is without an end. Leases that exist keep theirs."><Input mono type="number" min="0" {...number('defaultDays')} /></Field>
            <Field label="Days until a VM can be deleted" hint="After its lease has ended. It is then listed here, and stays until somebody deletes it."><Input mono type="number" min="0" {...number('graceDays')} /></Field>
          </div>
          <div className="flex justify-end"><Button type="submit" kind="primary" busy={saving}>Save</Button></div>
        </form>
      </Panel>
    </Section>
  );
}

function AdjustModal({ lease, path, onClose, onSaved }) {
  const [form, setForm] = useState({ exempt: !!lease.exempt, leaseDays: '', extendDays: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const number = (key) => ({ value: form[key], disabled: form.exempt, onChange: (event) => setForm((old) => ({ ...old, [key]: event.target.value })) });

  const save = async () => {
    setSaving(true); setError('');
    try {
      await api.put(path, {
        exempt: form.exempt,
        ...(form.leaseDays !== '' && { leaseDays: parseInt(form.leaseDays, 10) || 0 }),
        ...(form.extendDays !== '' && { extendDays: parseInt(form.extendDays, 10) || 0 }),
      });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not change the lease. Try again.');
      setSaving(false);
    }
  };

  return (
    <Modal title={`Lease of ${lease.name}`} onClose={saving ? () => {} : onClose} size="sm" onSubmit={save} actions={<>
      <Button onClick={onClose} disabled={saving}>Cancel</Button>
      <Button type="submit" kind="primary" busy={saving}>Save</Button>
    </>}>
      <Checkbox label="This VM never expires" hint="For what the lab itself needs, such as DNS." checked={form.exempt} onChange={(event) => setForm((old) => ({ ...old, exempt: event.target.checked }))} />
      <Field label="New length, in days" hint={`It is ${lease.leaseDays ? days(lease.leaseDays) : 'without an end'} now. A new length counts from today, and 0 is without an end. Leave it empty to keep it.`}><Input mono type="number" min="0" {...number('leaseDays')} /></Field>
      <Field label="Add days" hint="To the day on which it ends now. Leave it empty to add none."><Input mono type="number" {...number('extendDays')} /></Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}
