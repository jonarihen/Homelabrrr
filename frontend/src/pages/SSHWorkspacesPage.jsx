import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../api.js';
import Layout from '../components/Layout.jsx';
import Modal from '../components/Modal.jsx';
import ServerDirectory from '../components/ssh/ServerDirectory.jsx';
import SshSignIn from '../components/ssh/SshSignIn.jsx';
import Workspace from '../components/ssh/Workspace.jsx';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { freeName, hasRoom, showServer } from '../utils/workspaceLayout.js';
import { isValidVmRoute } from '../utils/apiPath.js';
import { useUncovered } from '../utils/touchDevice.js';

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
      if (signal.aborted) return undefined;
      const list = data.filter((vm) => isValidVmRoute(vm.nodeRef, vm.vmid))
        .sort((a, b) => Number(!!b.id) - Number(!!a.id) || a.name.localeCompare(b.name, undefined, { numeric: true }));
      setVms(list);
      setDirectoryState('ready');
      return list;
    } catch {
      if (signal.aborted) return undefined;
      setDirectoryState(verify ? 'failed' : 'ready');
      if (!verify) toast.error('Could not load the SSH servers.');
      return undefined;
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
    if (busy) return false;
    setBusy(true);
    try { await action(); return true; }
    catch (err) { toast.error(err.response?.data?.error || 'Could not change the workspace.'); return false; }
    finally { setBusy(false); }
  };
  const create = (title, layout, options) => run(async () => {
    const { data } = await api.post(base, { name: title, layout });
    saved(data);
    setName(null);
    navigate('/ssh/' + data.id, options);
  });
  const quickAccess = (id, options) => create(freeName('Quick access', projects), showServer({ active: null, servers: [] }, id), options);
  const open = (id) => {
    // One click for a first or temporary connection. Never change a named
    // project's layout just because someone opened a server on the home page.
    const quick = projects.find((p) => /^Quick access( \d+)?$/.test(p.name) && hasRoom(p.layout, id));
    return quick ? resume(quick, showServer(quick.layout, id)) : quickAccess(id);
  };
  const resume = (project, layout, options) => run(async () => {
    const { data } = await api.put(base + '/' + project.id, { revision: project.revision, layout });
    saved(data);
    navigate('/ssh/' + project.id, options);
  });
  const remove = async (project) => {
    if (!await confirm({ title: 'Delete ' + project.name + '?', message: 'This removes the layout and preset. Remote tmux sessions keep running.', confirmLabel: 'Delete', danger: true })) return;
    run(async () => {
      await api.delete(base + '/' + project.id, { data: { revision: project.revision } });
      setProjects((list) => list.filter((p) => p.id !== project.id));
    });
  };

  const verified = directoryState === 'ready' || directoryState === 'refreshing';

  // The SSH button of a VM leads here with the server to open: in the workspace
  // that was minimized, or else in the last one.
  const { state, pathname } = useLocation();
  const wanted = minimized ? null : state?.open;
  const handled = useRef(null);
  const [setup, setSetup] = useState(null); // { vm, files }: nobody has signed in to it yet
  const [asked, setAsked] = useState(null); // the server for a workspace that is open
  const [login, setLogin] = useState(null);
  const askedDone = useCallback(() => setAsked(null), []);
  const loginUsed = useCallback(() => setLogin(null), []);
  const uncovered = useUncovered();
  const place = async ({ id, nodeRef, vmid }, files) => {
    // No room in the one that is open: it stays connected beside a console of its own.
    if (current && !hasRoom(current.layout, id)) {
      openPlain(nodeRef, vmid, files);
      return;
    }
    // The address must not ask for it again after a reload.
    const options = { replace: true, state: null };
    setSetup(null);
    setAsked({ id, files });
    const last = projects.find((p) => hasRoom(p.layout, id));
    if (!current) {
      if (await (last ? resume(last, showServer(last.layout, id), options) : quickAccess(id, options))) return;
      setAsked(null);
    }
    navigate(pathname, options);
  };
  const openPlain = (nodeRef, vmid, files) => navigate(`/ssh/${nodeRef}/${vmid}${files ? '?view=files' : ''}`, { replace: true });
  const openWanted = useEffectEvent(({ nodeRef, vmid, files }) => {
    const vm = vms.find((item) => item.nodeRef === nodeRef && item.vmid === vmid);
    // Workspaces are for one's own VMs. Any other has its console on a page.
    if (!vm) openPlain(nodeRef, vmid, files);
    else if (vm.id) place(vm, files);
    else setSetup({ vm, files });
  });
  useEffect(() => {
    if (!wanted || !projects || !vms || !verified || handled.current === wanted) return;
    handled.current = wanted;
    openWanted(wanted);
  }, [wanted, projects, vms, verified]);
  useEffect(() => { if (!wanted) setSetup(null); }, [wanted]);
  const signedIn = async (details) => {
    const { nodeRef, vmid } = setup.vm;
    const list = await refresh();
    if (!list) throw new Error('not loaded');
    const id = list.find((vm) => vm.nodeRef === nodeRef && vm.vmid === vmid)?.id;
    // Details from before there were several hosts can fit two VMs. A workspace has
    // no id for those, but the console finds them.
    if (!id) { openPlain(nodeRef, vmid, setup.files); return; }
    setLogin({ id, ...details });
    place({ id, nodeRef, vmid }, setup.files);
  };
  const refreshing = directoryState === 'checking' || directoryState === 'refreshing';
  // Only an already mounted workspace may keep the previous directory while
  // checking access. Never expose those cached entries on the project list.
  if (error || (directoryState === 'failed' && (!vms || !current))) return <Layout><div role="alert" className="p-6 text-gray-300">{error || 'Could not load the SSH servers.'} <button type="button" className="text-orange-400" onClick={() => window.location.reload()}>Reload</button></div></Layout>;
  if (!projects || !vms || (!current && !verified) || (wanted && !current && !setup)) return <div role="status" className="p-6 text-sm text-gray-400">{wanted ? 'Opening the console…' : 'Loading SSH workspaces…'}</div>;
  const directory = { vms, refresh: () => refresh(!verified), refreshing, verified };
  // While somebody signs in to a new server, the workspace waits behind it.
  const signIn = setup && (
    <div className="flex h-dvh flex-col bg-gray-950" style={uncovered}>
      <div className="flex min-h-9 shrink-0 items-center border-b border-gray-800 bg-gray-900 px-2 pointer-coarse:min-h-11">
        <button type="button" onClick={() => navigate(-1)} className="inline-flex min-h-8 items-center gap-2 px-2 text-xs text-gray-300 hover:text-white pointer-coarse:min-h-11"><span aria-hidden="true" className="text-base">←</span> Back</button>
      </div>
      <div className="min-h-0 flex-1"><SshSignIn vm={setup.vm} onSaved={signedIn} /></div>
    </div>
  );
  if (current) return <>{signIn}<Workspace key={current.id} project={current} onSaved={saved} directory={directory}
    minimized={minimized || !!setup} onMinimize={(to) => onMinimize(current, to)} onNotice={onNotice} onLive={onLive}
    request={asked} onRequestDone={askedDone} login={login} onLoginUsed={loginUsed} /></>;
  if (signIn) return signIn;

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
