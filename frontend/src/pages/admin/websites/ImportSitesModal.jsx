import { useEffect, useState } from 'react';
import api from '../../../api.js';
import { Empty, Loading } from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import { Checkbox } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Tag } from '../../../components/Status.jsx';
import { Button, Rows } from '../../../components/sections.jsx';

/** The sites that a Caddy server had before the portal, to show them here as well. */
export default function ImportSitesModal({ server, onClose, onImported }) {
  const [found, setFound] = useState(null); // { sites, managedCount }
  const [chosen, setChosen] = useState(new Set());
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    api.get(`/websites/servers/${server.id}/discover`)
      .then(({ data }) => {
        if (!current) return;
        const sites = data.sites || [];
        setFound({ sites, managedCount: data.managedCount || 0 });
        setChosen(new Set(sites.filter((s) => s.importable).map((s) => s.domain)));
      })
      .catch((e) => { if (current) setError(e.response?.data?.error || 'The server did not tell its sites. Close this and try again.'); });
    return () => { current = false; };
  }, [server.id]);

  const toggle = (domain) => setChosen((old) => { const next = new Set(old); if (!next.delete(domain)) next.add(domain); return next; });
  const run = async () => {
    setImporting(true); setError('');
    try {
      const { data } = await api.post(`/websites/servers/${server.id}/import`, { domains: [...chosen] });
      const skipped = data.skipped?.length || 0;
      onImported(`${data.imported.length} ${data.imported.length === 1 ? 'site' : 'sites'} imported from ${server.name}${skipped ? `, ${skipped} left out` : ''}.`);
    } catch (e) {
      setError(e.response?.data?.error || 'The sites could not be imported. Try again.');
      setImporting(false);
    }
  };
  const close = () => { if (!importing) onClose(); };

  return (
    <Modal
      title={`Import sites from ${server.name}`} size="lg" onClose={close} onSubmit={run}
      actions={<>
        <Button onClick={close}>Close</Button>
        {found?.sites.length > 0 && <Button type="submit" kind="primary" busy={importing} disabled={chosen.size === 0}>Import {chosen.size} {chosen.size === 1 ? 'site' : 'sites'}</Button>}
      </>}
    >
      <p className="text-sm text-gray-400">These were set up on the server itself. The portal only lists them: it never changes a site that it did not make.</p>
      {!found && !error && <Loading label="Reading the sites…" />}
      {found && (found.sites.length === 0 ? <Empty title="No other sites on this server">{found.managedCount > 0 && 'It only has those that the portal made.'}</Empty> : (
        <Rows>
          {found.sites.map((s) => (
            <div key={s.domain} className="px-4 py-3">
              <Checkbox
                disabled={!s.importable} checked={chosen.has(s.domain)} onChange={() => toggle(s.domain)}
                label={<span className="flex flex-wrap items-center gap-2">
                  <span className="break-all">{s.domain}</span>
                  {s.wildcard && <Tag className="font-mono" title="Covered by this certificate">{s.wildcard}</Tag>}
                  {s.guarded && <Tag title="Caddy only lets some addresses in, or asks for a password">restricted</Tag>}
                </span>}
                hint={<>
                  {s.kind === 'reverse_proxy' ? <>leads to <span className="break-all font-mono">{s.upstreamTls ? 'https://' : ''}{s.upstreamHost}:{s.upstreamPort}</span></> : <span className="font-mono">{s.kind}</span>}
                  {s.blockedReason && <span className="block">{s.blockedReason}</span>}
                </>}
              />
            </div>
          ))}
        </Rows>
      ))}
      {found?.sites.length > 0 && found.managedCount > 0 && <p className="text-xs text-gray-400">{found.managedCount} more {found.managedCount === 1 ? 'was' : 'were'} made by the portal and {found.managedCount === 1 ? 'is' : 'are'} not listed here.</p>}
      <ErrorCallout error={error} />
    </Modal>
  );
}
