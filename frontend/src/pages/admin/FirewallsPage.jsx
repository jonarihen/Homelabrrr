import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Page from '../../components/Page.jsx';
import Status from '../../components/Status.jsx';
import { Button, Fact, Panel, Section } from '../../components/sections.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import FirewallFormModal from './firewalls/FirewallFormModal.jsx';

export default function FirewallsPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const [firewalls, setFirewalls] = useState([]);
  const [statuses, setStatuses] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // { firewall }, without one for a new firewall
  const [grouping, setGrouping] = useState({}); // id → true while it runs, or how it ended

  const load = useCallback(() => api.get('/admin/firewalls').then(({ data }) => {
    setFirewalls(data);
    setError('');
    data.forEach((fw) => {
      setStatuses((prev) => ({ ...prev, [fw.id]: { loading: true } }));
      api.get(`/admin/firewalls/${fw.id}/status`)
        .then((r) => setStatuses((prev) => ({ ...prev, [fw.id]: { ...r.data, loading: false } })))
        .catch(() => setStatuses((prev) => ({ ...prev, [fw.id]: { online: false, loading: false, error: 'The portal could not check it. Reload the page to try again.' } })));
    });
  }).catch((e) => setError(e.response?.data?.error || 'The firewalls could not be loaded. Reload the page to try again.')).finally(() => setLoading(false)), []);

  useEffect(() => { load(); }, [load]);

  const groupRules = async (fw) => {
    if (!await confirm({
      title: `Group the rules on ${fw.name}?`,
      message: 'Port forwards get one group per member, and the rules of the lab one per network they come from. Rules are moved so that each group stands together; the order inside a group stays.\n\nA firewall uses the first rule that fits. If you ordered rules that block something by hand, check them afterwards.',
      confirmLabel: 'Group the rules',
    })) return;
    setGrouping((prev) => ({ ...prev, [fw.id]: true }));
    try {
      const { data } = await api.post(`/admin/firewalls/${fw.id}/regroup-policies`);
      if (data.warnings?.length) console.warn('[regroup] warnings:', data.warnings);
      const count = (n) => `${n} ${n === 1 ? 'rule' : 'rules'}`;
      setGrouping((prev) => ({ ...prev, [fw.id]: {
        done: `Done: ${count(data.rootRelabeled + data.labRelabeled)} got another group, ${count(data.rootMoved + data.labMoved)} moved.`,
        // "root policy 12 move: …"; the rest of it is for the console.
        left: (data.warnings || []).map((text) => text.match(/policy (\d+)/)?.[1]).filter(Boolean),
      } }));
    } catch (e) {
      setGrouping((prev) => ({ ...prev, [fw.id]: { error: e.response?.data?.error || 'The rules could not be grouped. Try again.' } }));
    }
  };

  const remove = async ({ id, name }) => {
    if (!await confirm({
      title: `Delete ${name}?`,
      message: 'The portal forgets the address and API key of this firewall. The firewall itself is not changed. Its networks and port forwards have to be removed first.',
      confirmLabel: 'Delete firewall',
      danger: true,
    })) return;
    try {
      await api.delete(`/admin/firewalls/${id}`);
      toast.success(`The portal has forgotten ${name}.`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.error || `${name} could not be deleted. Try again.`);
    }
  };

  return (
    <Page
      title="Firewalls" about="The FortiGate firewalls on which the portal makes networks, network rules and port forwards."
      actions={<Button kind="primary" onClick={() => setForm({})}>Add firewall</Button>}
    >
      <ErrorCallout error={error} />
      {loading ? <Loading label="Loading the firewalls…" rows={4} /> : firewalls.length === 0 && !error ? (
        <Empty title="No firewall yet">Add a FortiGate, and the portal can make networks with internet access, rules between them and port forwards.</Empty>
      ) : firewalls.map((fw) => (
        <FirewallPanel key={fw.id} fw={fw} status={statuses[fw.id] || { loading: true }} grouping={grouping[fw.id]} onGroup={() => groupRules(fw)} onEdit={() => setForm({ firewall: fw })} onDelete={() => remove(fw)} />
      ))}
      {form && <FirewallFormModal firewall={form.firewall} onClose={() => setForm(null)} onSaved={(name) => { toast.success(`${name} is saved.`); load(); }} />}
    </Page>
  );
}

function FirewallPanel({ fw, status, grouping, onGroup, onEdit, onDelete }) {
  return (
    <Section
      title={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{fw.name}{status.loading ? <Status>Checking</Status> : status.online ? <Status tone="ok">Online</Status> : <Status tone="danger">Offline</Status>}</span>}
      about={<span className="font-mono">{fw.host}:{fw.port}</span>}
      actions={<>
        <Button size="small" onClick={onEdit} aria-label={`Edit firewall ${fw.name}`}>Edit</Button>
        <Button size="small" kind="danger" onClick={onDelete} aria-label={`Delete firewall ${fw.name}`}>Delete</Button>
      </>}
    >
      {!status.online && !status.loading && <ErrorCallout error={status.error || 'The firewall does not answer.'} />}
      <Panel>
        <div className="grid gap-x-8 lg:grid-cols-2">
          <dl>
            <Fact label="VLANs on it">{status.vlanCount}</Fact>
            <Fact label="Tags it takes" mono>{fw.vlan_range_start && `${fw.vlan_range_start}–${fw.vlan_range_end}`}</Fact>
            <Fact label="Virtual firewall (VDOM)" mono>{fw.vdom}</Fact>
            <Fact label="Certificate">{fw.verify_tls !== false ? 'checked' : <span className="text-yellow-400">not checked</span>}</Fact>
          </dl>
          <dl className="max-lg:border-t max-lg:border-gray-800">
            <Fact label="Interface of the networks" mono>{fw.parent_interface}</Fact>
            <Fact label="Interface to the internet" mono>{fw.wan_interface}</Fact>
            <Fact label="FortiOS" mono>{status.version}</Fact>
            <Fact label="Serial number" mono>{status.serial}</Fact>
          </dl>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-gray-800 pt-3">
          <div className="min-w-0 max-w-2xl flex-1 basis-60 text-xs text-gray-400">
            <p className="text-sm text-gray-100">Group its rules</p>
            <p className="mt-0.5">Sorts the list on the firewall itself, so that it can be read: by member for port forwards, by network for the rest.</p>
            <div role="status">
              {grouping?.done && <p className="mt-1 text-green-400">{grouping.done}</p>}
              {grouping?.left?.length > 0 && <p className="mt-1 text-yellow-400">Not all of them: look at rule {[...new Set(grouping.left)].join(', ')} on the firewall.</p>}
            </div>
            {grouping?.error && <p role="alert" className="mt-1 text-red-400">{grouping.error}</p>}
          </div>
          <Button onClick={onGroup} busy={grouping === true} disabled={!status.online}>Group rules</Button>
        </div>
      </Panel>
    </Section>
  );
}
