import { useCallback, useState, useEffect } from 'react';
import { Empty, Loading } from '../components/Callout.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import { Input, Select } from '../components/Field.jsx';
import Layout from '../components/Layout.jsx';
import Page from '../components/Page.jsx';
import PrereqCallout from '../components/PrereqCallout.jsx';
import { Button } from '../components/sections.jsx';
import Status, { Tag } from '../components/Status.jsx';
import Steps from '../components/Steps.jsx';
import Table from '../components/Table.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import useLinkedRow from '../hooks/useLinkedRow.js';
import api from '../api.js';
import { decodeNodeRef, routeNode, vmIdentityKey } from '../utils/nodeRef.js';
import { startPolling } from '../utils/polling.js';
import { filterSites, IN_FLIGHT, isInspectionOn, SITE_STATES, siteState, siteStatusCounts } from '../utils/siteEdit.js';
import { EditModal, PublishModal } from './websites/SiteModals.jsx';

const inFlight = (site) => IN_FLIGHT.includes(site.status);
// A route the portal made and that leads to an address has one that can be changed.
// Imported sites are changed in the Caddyfile, and a folder of files has no address.
const isProxy = (site) => !site.kind || site.kind === 'reverse_proxy';
const canEdit = (site) => site.managed !== false && isProxy(site) && !inFlight(site);

export default function WebsitesPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const [servers, setServers] = useState([]);
  const [sites, setSites] = useState([]);
  const [upstream, setUpstream] = useState({ isAdmin: false, vms: [], subnets: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [publishing, setPublishing] = useState(false);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(null); // the id of the site that is being changed
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const linked = useLinkedRow('site', () => { setQuery(''); setStatus('all'); });

  const load = useCallback(async () => {
    try {
      const [cfg, s, up] = await Promise.all([
        api.get('/websites/config'),
        api.get('/websites/sites'),
        api.get('/websites/upstream-options'),
      ]);
      setServers(cfg.data.servers || []);
      setSites(s.data || []);
      setUpstream(up.data || { isAdmin: false, vms: [], subnets: [] });
      setLoadError(null);
      // Names come from Proxmox; until (or unless) they load, a VM goes by its number.
      if (up.data?.vms?.length) {
        api.get('/vms').then((r) => {
          // Key by node+vmid (VMIDs repeat across clusters); legacy rows store a bare node name.
          const names = new Map();
          for (const vm of r.data || []) {
            names.set(vmIdentityKey(vm), vm.name);
            names.set(`${decodeNodeRef(routeNode(vm)).nodeName}-${vm.vmid}`, vm.name);
          }
          setUpstream((u) => ({ ...u, vms: u.vms.map((vm) => ({ ...vm, name: names.get(vmIdentityKey(vm)) })) }));
        }).catch(() => {});
      }
    } catch (e) { setLoadError(e); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Publishing chains off a registered Caddy server that knows its own WAN IP —
  // without it the DNS pre-check cannot tell the user where to point the A
  // record, and the certificate step will never validate.
  const canManage = !!(user?.isAdmin || user?.permissions?.canManageWebsites);
  const noWanIp = servers.length > 0 && servers.every((server) => !server.wanIp);

  // While something is published, its steps are followed.
  const hasInFlight = sites.some(inFlight);
  useEffect(() => {
    if (!hasInFlight) return undefined;
    return startPolling({
      request: async (signal) => (await api.get('/websites/sites', { signal })).data || [],
      onUpdate: setSites,
      shouldContinue: (updated) => updated.some(inFlight),
    });
  }, [hasInFlight]);

  const retry = async (site) => {
    setBusy(site.id);
    try { const r = await api.post(`/websites/sites/${site.id}/retry`); setSites((list) => list.map((other) => (other.id === site.id ? r.data : other))); }
    catch (e) { toast.error(e.response?.data?.error || `${site.domain} could not be tried again.`); }
    finally { setBusy(null); }
  };
  const remove = async (site) => {
    if (!await confirm({ title: 'Delete website', message: `Delete ${site.domain}? The address stops working at once. The VM behind it stays as it is.`, confirmLabel: 'Delete website', danger: true })) return;
    setBusy(site.id);
    try { await api.delete(`/websites/sites/${site.id}`); toast.success(`${site.domain} is deleted.`); await load(); }
    catch (e) { toast.error(e.response?.data?.error || `${site.domain} could not be deleted. Try again.`); }
    finally { setBusy(null); }
  };

  const shown = filterSites(sites, { query, status });
  const counts = siteStatusCounts(sites, status);
  const publish = <Button kind="primary" onClick={() => setPublishing(true)}>Publish a website</Button>;
  const hasInspection = (site) => !!servers.find((server) => String(server.id) === String(site.serverId))?.hasInspection;

  const columns = [
    { key: 'domain', title: 'Domain', sort: (site) => site.domain, render: (site) => (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <a href={site.url} target="_blank" rel="noreferrer" className="text-orange-400 underline-offset-2 hover:underline">{site.domain}</a>
        {site.managed === false && <Tag title="It is in the Caddyfile, and is changed there">Imported</Tag>}
        {site.wildcard && <Tag title="Covered by this wildcard certificate" className="font-mono">{site.wildcard}</Tag>}
        {hasInspection(site) && !isInspectionOn(site) && <Tag title="Published without the SSL inspection of the FortiGate, so it takes none of its certificate slots">No inspection</Tag>}
      </span>
    ) },
    { key: 'state', title: 'State', sort: (site) => siteState(site)[1], render: (site) => <Status tone={siteState(site)[0]}>{siteState(site)[1]}</Status> },
    { key: 'to', title: 'Leads to', mono: true, render: (site) => (isProxy(site) ? `${site.upstreamHost}:${site.upstreamPort}` : site.kind) },
    ...(sites.some((site) => site.ownerUsername && site.ownerUsername !== user?.username) ? [{ key: 'owner', title: 'Belongs to', sort: (site) => site.ownerUsername, render: (site) => site.ownerUsername }] : []),
  ];

  return (
    <Layout>
      <Page title="Websites" about="Publish a domain that leads to your VM, with a certificate of its own." actions={sites.length > 0 && servers.length > 0 && publish}>
        {loading ? <Loading label="Loading the websites…" />
          : loadError ? <ErrorCallout error={loadError} fallback="The websites could not be loaded. Reload the page to try again." />
            : servers.length === 0 ? (
              <PrereqCallout
                title="There is no reverse proxy yet"
                detail="Publishing a website needs a Caddy server in the portal. It holds the certificate and passes the domain on to your VM."
                to={canManage ? '/admin/websites' : undefined}
                actionLabel="Add a Caddy server"
                ask={{ kind: 'other', wanted: { subject: 'Publishing websites: no reverse proxy yet' }, label: 'Ask for it' }}
              />
            ) : <>
              {noWanIp && (
                <PrereqCallout
                  title="The reverse proxy has no public address"
                  detail="Nobody can be told where to point a domain, and certificates keep failing. Set the WAN IP of the Caddy server, or link a FortiGate that has an external IP."
                  to={canManage ? '/admin/websites' : undefined}
                  actionLabel="Set the WAN IP"
                  ask={{ kind: 'other', wanted: { subject: 'Publishing websites: the proxy has no WAN IP' }, label: 'Ask for it' }}
                />
              )}
              {sites.length > 1 && (
                <div className="flex flex-wrap gap-3">
                  <div className="w-full sm:w-72"><Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={user?.isAdmin ? 'Domain, address or owner' : 'Domain or address'} aria-label="Search websites" /></div>
                  {(Object.keys(counts).length > 1 || status !== 'all') && (
                    <div className="w-full sm:w-52">
                      <Select aria-label="State" value={status} onChange={(e) => setStatus(e.target.value)}>
                        <option value="all">All states ({sites.length})</option>
                        {Object.entries(counts).map(([group, n]) => <option key={group} value={group}>{SITE_STATES[group]?.[1] || group} ({n})</option>)}
                      </Select>
                    </div>
                  )}
                </div>
              )}
              <Table
                label="Websites" columns={columns} rows={shown} sortBy={{ key: 'domain', desc: false }} rowProps={(site) => linked(site.id)}
                detail={(site) => (site.status !== 'live' && (site.steps?.length > 0 || site.statusDetail) ? <Progress site={site} /> : null)}
                actions={(site) => <>
                  {!inFlight(site) && site.status !== 'live' && <Button size="small" busy={busy === site.id} onClick={() => retry(site)} title={['blocked', 'conflict'].includes(site.status) ? 'Once what is described below is solved' : undefined} aria-label={`Try ${site.domain} again`}>Try again</Button>}
                  {canEdit(site) && <Button size="small" disabled={busy === site.id} onClick={() => setEditing(site)} aria-label={`Edit ${site.domain}`}>Edit</Button>}
                  <Button size="small" kind="danger" disabled={busy === site.id} onClick={() => remove(site)} aria-label={`Delete ${site.domain}`}>Delete</Button>
                </>}
                empty={sites.length > 0 ? <Empty title="No website matches" action={<Button onClick={() => { setQuery(''); setStatus('all'); }}>Show all websites</Button>} />
                  : <Empty title="No websites yet" action={publish}>Point the A record of a domain at {servers[0].wanIp ? <span className="font-mono text-gray-100">{servers[0].wanIp}</span> : 'the public address of the lab'}, then publish it here.</Empty>}
              />
            </>}
      </Page>
      {publishing && <PublishModal servers={servers} upstream={upstream} isAdmin={!!user?.isAdmin} onClose={() => setPublishing(false)} onPublished={() => { setPublishing(false); load(); }} />}
      {editing && (
        <EditModal
          site={editing} upstream={upstream} isAdmin={!!user?.isAdmin} serverHasInspection={hasInspection(editing)}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }}
        />
      )}
    </Layout>
  );
}

function Progress({ site }) {
  return (
    <div className="max-w-3xl">
      {site.statusDetail && !inFlight(site) && <p className="mb-2 text-[13px] text-gray-100 wrap-anywhere">{site.statusDetail}</p>}
      {site.steps?.length > 0 && <Steps label={`Steps of ${site.domain}`} steps={site.steps} />}
    </div>
  );
}
