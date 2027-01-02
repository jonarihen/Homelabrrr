import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api.js';
import Layout from '../components/Layout.jsx';
import Modal from '../components/Modal.jsx';
import ServerDirectory from '../components/ssh/ServerDirectory.jsx';
import Workspace from '../components/ssh/Workspace.jsx';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { showServer } from '../utils/workspaceLayout.js';
import { isValidVmRoute } from '../utils/apiPath.js';

const base = '/ssh/workspaces';

export default function SSHWorkspacesPage({ workspaceId, minimized, onMinimize, onNotice, onLive }) {
  const navigate = useNavigate();
  const [projects, setProjects] = useState(null);
  const [vms, setVms] = useState(null);
  const [directoryState, setDirectoryState] = useState('checking');
  const request = useRef(null);
  const [error, setError] = useState('');
  const [name, setName] = useState(null);
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();
  const current = projects?.find((p) => String(p.id) === workspaceId);
  useDocumentTitle(current ? current.name + ' · SSH' : 'SSH Workspaces', !minimized);

  const refresh = useCallback(async (verify) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setDirectoryState(verify ? 'checking' : 'refreshing');
    try {
      const { data } = await api.get(base + '/servers', { signal });
      if (signal.aborted) return;
      setVms(data.filter((vm) => isValidVmRoute(vm.nodeRef, vm.vmid))
        .sort((a, b) => Number(!!b.id) - Number(!!a.id) || a.name.localeCompare(b.name, undefined, { numeric: true })));
      setDirectoryState('ready');
    } catch {
      if (signal.aborted) return;
      setDirectoryState(verify ? 'failed' : 'ready');
      if (!verify) toast.error('Could not load the SSH servers.');
    }
  }, [toast]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.get(base, { signal }).then(({ data }) => { if (!signal.aborted) setProjects(data); })
      .catch(() => { if (!signal.aborted) setError('Could not load your workspaces.'); });
    return () => controller.abort();
  }, []);

  // Recheck assignments on restore without replacing the live layout.
  useEffect(() => {
    if (minimized) {
      setDirectoryState('checking');
      return;
    }
    refresh(true);
    return () => request.current?.abort();
  }, [minimized, refresh]);

  const saved = useCallback((project) => {
    setProjects((list) => [project, ...list.filter((p) => p.id !== project.id)]);
  }, []);

  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    try { await action(); }
    catch (err) { toast.error(err.response?.data?.error || 'Could not change the workspace.'); }
    finally { setBusy(false); }
  };
  const create = (title, layout) => run(async () => {
    const { data } = await api.post(base, { name: title, layout });
    saved(data);
    setName(null);
    navigate('/ssh/' + data.id);
  });
  const open = (id) => {
    // One click for a first or temporary connection. Never change a named
    // project's layout just because someone opened a server on the home page.
    const quick = projects.find((p) => p.name === 'Quick access');
    const next = { id, tabs: [{ kind: 'shell' }], selected: 0, identity: null };
    if (!quick) return create('Quick access', { active: id, servers: [next] });
    return resume(quick, showServer(quick.layout, id));
  };
  const resume = (project, layout) => run(async () => {
    const { data } = await api.put(base + '/' + project.id, { revision: project.revision, layout });
    saved(data);
    navigate('/ssh/' + project.id);
  });
  const remove = async (project) => {
    if (!await confirm({ title: 'Delete ' + project.name + '?', message: 'This removes the layout and preset. Remote tmux sessions keep running.', confirmLabel: 'Delete', danger: true })) return;
    run(async () => {
      await api.delete(base + '/' + project.id, { data: { revision: project.revision } });
      setProjects((list) => list.filter((p) => p.id !== project.id));
    });
  };

  const verified = directoryState === 'ready' || directoryState === 'refreshing';
  const refreshing = directoryState === 'checking' || directoryState === 'refreshing';
  // Only an already mounted workspace may keep the previous directory while
  // checking access. Never expose those cached entries on the project list.
  if (error || (directoryState === 'failed' && (!vms || !current))) return <Layout><div role="alert" className="p-6 text-gray-300">{error || 'Could not load the SSH servers.'} <button type="button" className="text-orange-400" onClick={() => window.location.reload()}>Reload</button></div></Layout>;
  if (!projects || !vms || (!current && !verified)) return <div role="status" className="p-6 text-sm text-gray-400">Loading SSH workspaces…</div>;
  const directory = { vms, refresh: () => refresh(!verified), refreshing, verified };
  if (current) return <Workspace key={current.id} project={current} onSaved={saved} directory={directory}
    minimized={minimized} onMinimize={(to) => onMinimize(current, to)} onNotice={onNotice} onLive={onLive} />;

  return (
    <Layout>
      <div className="mx-auto max-w-6xl space-y-8 p-4 sm:p-7">
        <header className="flex flex-wrap items-center gap-4">
          <div className="mr-auto">
            <h1 className="aaris-display text-lg text-gray-100">SSH Workspaces</h1>
            <p className="mt-1 text-sm text-gray-400">Resume your last layout or start from a saved preset.</p>
          </div>
          <button type="button" className="btn-primary px-4 py-2 text-sm" disabled={busy} onClick={() => setName('')}>+ New workspace</button>
        </header>
        {workspaceId && <p role="alert" className="text-sm text-orange-400">That workspace is unavailable.</p>}
        {projects.length > 0 && (
          <section aria-label="Saved workspaces" className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {projects.map((p) => (
              <article key={p.id} className="flex min-w-0 flex-col gap-3 border border-gray-800 bg-gray-900 p-4">
                <h2 className="truncate font-medium text-gray-100" title={p.name}>{p.name}</h2>
                <p className="truncate font-mono text-xs text-gray-400">
                  {p.layout.servers.map((s) => vms.find((vm) => vm.id === s.id)?.name || 'Unavailable').join(' · ') || 'No open servers'}
                </p>
                <div className="flex flex-wrap items-center gap-4 border-t border-gray-800 pt-3 text-xs">
                  <Link className="font-medium text-orange-400 hover:text-orange-300 pointer-coarse:flex pointer-coarse:min-h-10 pointer-coarse:items-center pointer-coarse:pr-4 pointer-coarse:text-sm" to={'/ssh/' + p.id}>Resume →</Link>
                  {p.preset && <button type="button" className="text-gray-300 hover:text-white" disabled={busy} onClick={() => resume(p, p.preset)}>From preset</button>}
                  <button type="button" className="ml-auto text-gray-400 hover:text-red-400" disabled={busy} onClick={() => remove(p)}>Delete</button>
                </div>
              </article>
            ))}
          </section>
        )}
        <ServerDirectory {...directory} open={open} busy={busy} />
      </div>
      {name !== null && (
        <Modal title="New workspace" size="sm" onClose={() => setName(null)}>
          <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); create(name.trim(), { active: null, servers: [] }); }}>
            <label className="block text-sm text-gray-300">Workspace name
              <input autoFocus className="input mt-2" required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Storefront" />
            </label>
            <div className="flex justify-end gap-3 text-sm">
              <button type="button" onClick={() => setName(null)} className="text-gray-400">Cancel</button>
              <button type="submit" className="btn-primary px-4 py-2" disabled={!name.trim() || busy}>Create workspace</button>
            </div>
          </form>
        </Modal>
      )}
    </Layout>
  );
}
