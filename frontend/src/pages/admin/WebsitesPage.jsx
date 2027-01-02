import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import { Select } from '../../components/Field.jsx';
import Page from '../../components/Page.jsx';
import Status, { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { Button, Fact, Panel, Section } from '../../components/sections.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useLinkedRow from '../../hooks/useLinkedRow.js';
import { siteState } from '../../utils/siteEdit.js';
import CaddyServerModal from './websites/CaddyServerModal.jsx';
import ImportSitesModal from './websites/ImportSitesModal.jsx';

const sites = (count) => `${count} ${count === 1 ? 'site' : 'sites'}`;

export default function AdminWebsitesPage() {
  const linked = useLinkedRow('site');
  const confirm = useConfirm();
  const toast = useToast();
  const [servers, setServers] = useState([]);
  const [statuses, setStatuses] = useState({});
  const [published, setPublished] = useState([]);
  const [users, setUsers] = useState([]);
  const [firewalls, setFirewalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // { server }, without one for a new server
  const [importFrom, setImportFrom] = useState(null); // { id, name }
  const [syncing, setSyncing] = useState(null);

  const load = useCallback(async () => {
    try {
      const [srv, st, us, fw] = await Promise.all([
        api.get('/websites/servers'),
        api.get('/websites/admin/sites'),
        api.get('/websites/admin/users'),
        api.get('/websites/firewalls'),
      ]);
      setServers(srv.data || []);
      setPublished(st.data || []);
      setUsers(us.data || []);
      setFirewalls(fw.data || []);
      setError('');
      (srv.data || []).forEach((s) => {
        setStatuses((prev) => ({ ...prev, [s.id]: { loading: true } }));
        api.get(`/websites/servers/${s.id}/status`)
          .then((r) => setStatuses((prev) => ({ ...prev, [s.id]: { ...r.data, loading: false } })))
          .catch(() => setStatuses((prev) => ({ ...prev, [s.id]: { online: false, loading: false, error: 'The portal could not check it. Reload the page to try again.' } })));
      });
    } catch (e) {
      setError(e.response?.data?.error || 'The websites could not be loaded. Reload the page to try again.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const removeServer = async ({ id, name }) => {
    if (!await confirm({
      title: `Delete ${name}?`,
      message: 'The portal forgets the address and keys of this Caddy server. The server itself is not changed. Published sites have to be removed first.',
      confirmLabel: 'Delete server',
      danger: true,
    })) return;
    try { await api.delete(`/websites/servers/${id}`); toast.success(`The portal has forgotten ${name}.`); load(); }
    catch (e) { toast.error(e.response?.data?.error || `${name} could not be deleted. Try again.`); }
  };

  const syncServer = async (s) => {
    setSyncing(s.id);
    try {
      const { data } = await api.post(`/websites/servers/${s.id}/sync`);
      if (data.mode === 'caddyfile') toast.success(`${sites(data.sites)} written on ${s.name}, and Caddy has read them.`);
      else if (data.repaired.length) toast.success(`Back on ${s.name}: ${data.repaired.join(', ')}.`);
      else toast.success(`Nothing was missing on ${s.name}.`);
      if (data.conflicted?.length) toast.error(`Another entry on ${s.name} answers first for ${data.conflicted.join(', ')}. Remove that entry there.`);
      load();
    } catch (e) { toast.error(e.response?.data?.error || `${s.name} could not be synced. Try again.`); }
    finally { setSyncing(null); }
  };

  const assign = async (site, userId) => {
    try {
      await api.post(`/websites/admin/sites/${site.id}/assign`, { userId: userId === '' ? null : userId });
      toast.success(`${site.domain} now belongs to ${users.find((u) => String(u.id) === userId)?.username || 'nobody'}.`);
      load();
    } catch (e) { toast.error(e.response?.data?.error || `The owner of ${site.domain} could not be changed. Try again.`); }
  };

  const deleteSite = async (site) => {
    if (!await confirm({ title: `Delete ${site.domain}?`, message: 'The address stops working. The VM behind it is not changed.', confirmLabel: 'Delete site', danger: true })) return;
    try { await api.delete(`/websites/admin/sites/${site.id}`); toast.success(`${site.domain} is deleted.`); load(); }
    catch (e) { toast.error(e.response?.data?.error || `${site.domain} could not be deleted. Try again.`); }
  };

  const columns = [
    {
      key: 'domain', title: 'Address', sort: (s) => s.domain,
      render: (s) => <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <a href={s.url} target="_blank" rel="noreferrer" className="break-all text-orange-400 underline-offset-2 hover:underline">{s.domain}</a>
        {s.managed === false && <Tag title="It was set up on the Caddy server itself and is changed there">imported</Tag>}
        {s.wildcard && <Tag className="font-mono" title="Covered by this certificate">{s.wildcard}</Tag>}
      </span>,
    },
    { key: 'upstream', title: 'Leads to', mono: true, className: 'md:whitespace-nowrap', render: (s) => (s.kind && s.kind !== 'reverse_proxy' ? s.kind : `${s.upstreamHost}:${s.upstreamPort}`) },
    { key: 'status', title: 'State', sort: (s) => s.status, render: (s) => <SiteStatus site={s} /> },
    {
      key: 'owner', title: 'Owner',
      render: (s) => (
        <Select aria-label={`Owner of ${s.domain}`} value={s.ownerUserId || ''} onChange={(e) => assign(s, e.target.value)}>
          <option value="">Nobody</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.username}{u.isAdmin ? ' (administrator)' : ''}</option>)}
        </Select>
      ),
    },
  ];

  return (
    <Page
      title="All websites" about="The sites of every member, and the Caddy servers that put them on the internet."
      actions={<>
        {/* Publishing lives on the page that every member has. */}
        <Button to="/websites">Publish a website</Button>
        <Button kind="primary" onClick={() => setForm({})}>Add Caddy server</Button>
      </>}
    >
      <ErrorCallout error={error} />

      <Section title="Caddy servers">
        {loading ? <Loading label="Loading the servers…" rows={2} /> : servers.length === 0 ? !error && (
          <Empty title="No Caddy server yet">Caddy receives the visitors, gets a certificate for each site and passes them on to the VM. Add the one you run, and members can publish websites.</Empty>
        ) : servers.map((s) => (
          <ServerPanel key={s.id} server={s} status={statuses[s.id] || { loading: true }} syncing={syncing === s.id} onSync={() => syncServer(s)} onImport={() => setImportFrom(s)} onEdit={() => setForm({ server: s })} onDelete={() => removeServer(s)} />
        ))}
      </Section>

      <Section title="Published sites">
        {loading ? <Loading label="Loading the sites…" /> : (
          <Table
            label="Published sites" columns={columns} rows={published} rowProps={(s) => linked(s.id)}
            actions={(s) => <Button size="small" kind="danger" onClick={() => deleteSite(s)}>Delete</Button>}
            empty={!error && <Empty title="No sites yet">What members publish is listed here.</Empty>}
          />
        )}
      </Section>

      {form && (
        <CaddyServerModal
          server={form.server} firewalls={firewalls} onClose={() => setForm(null)}
          onSaved={({ id, name, warning }) => {
            const added = !form.server;
            setForm(null);
            if (warning) toast.error(warning); // stays until it is read
            else toast.success(`${name} is saved.`);
            load();
            // Show what the server has already, right away.
            if (added) setImportFrom({ id, name });
          }}
        />
      )}
      {importFrom && <ImportSitesModal key={importFrom.id} server={importFrom} onClose={() => setImportFrom(null)} onImported={(message) => { setImportFrom(null); toast.success(message); load(); }} />}
    </Page>
  );
}

const AUTH = { none: 'nothing', bearer: 'token', basic: 'user and password', header: 'header' };

function ServerPanel({ server: s, status, syncing, onSync, onImport, onEdit, onDelete }) {
  const inFile = s.mode === 'caddyfile';
  return (
    <Panel
      title={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{s.name}{status.loading ? <Status>Checking</Status> : status.online ? <Status tone="ok">Online</Status> : <Status tone="danger">Offline</Status>}</span>}
      about={<span className="break-all font-mono">{s.apiUrl}</span>}
      actions={<>
        <Button size="small" onClick={onSync} busy={syncing} title={inFile ? 'Writes the file with the sites again and lets Caddy read it' : 'Puts back what is missing on the server'}>Sync now</Button>
        <Button size="small" onClick={onImport}>Import sites</Button>
        <Button size="small" onClick={onEdit} aria-label={`Edit ${s.name}`}>Edit</Button>
        <Button size="small" kind="danger" onClick={onDelete} aria-label={`Delete ${s.name}`}>Delete</Button>
      </>}
    >
      {!status.online && !status.loading && <ErrorCallout error={status.error || 'The server does not answer.'} className="mb-4" />}
      {status.missingRoutes?.length > 0 && (
        <Callout tone="warning" className="mb-4" title={`${sites(status.missingRoutes.length)} missing on the server: ${status.missingRoutes.join(', ')}`}>
          Caddy was restarted or read its Caddyfile again, and forgot what the portal had told it. The portal repairs this every five minutes, or at once with Sync now. Set up SSH under Edit, and it does not happen again.
        </Callout>
      )}
      <div className="grid gap-x-8 lg:grid-cols-2">
        <dl>
          <Fact label="Sites">{s.siteCount}</Fact>
          <Fact label="Routes of the portal on it">{status.managedRoutes}</Fact>
          <Fact label="After a restart">{inFile ? <span title={s.snippetPath}>sites stay, they are in a file</span> : 'sites come back within five minutes'}</Fact>
          <Fact label="Public address" mono>{s.wanIp || 'not known'}</Fact>
        </dl>
        <dl className="max-lg:border-t max-lg:border-gray-800">
          <Fact label="Signs in with">{AUTH[s.authType] || s.authType}{!s.hasAuth && s.authType && s.authType !== 'none' && <span className="text-yellow-400">, which is not set</span>}</Fact>
          <Fact label="Certificate">{s.verifyTls ? 'checked' : 'not checked'}</Fact>
          <Fact label="Firewall">{s.fortigateName}</Fact>
          <Fact label="Inspection profile" mono>{s.inspectionProfile}</Fact>
        </dl>
      </div>
    </Panel>
  );
}

function SiteStatus({ site }) {
  const [tone, say] = siteState(site);
  return <>
    <Status tone={tone}>{say}</Status>
    {site.statusDetail && site.status !== 'live' && <span className="mt-0.5 block max-w-xs text-xs text-gray-400">{site.statusDetail}</span>}
  </>;
}
