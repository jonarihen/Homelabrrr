import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../api.js';
import Callout, { Empty, Loading } from '../components/Callout.jsx';
import Field, { Input } from '../components/Field.jsx';
import Layout from '../components/Layout.jsx';
import Modal from '../components/Modal.jsx';
import Page from '../components/Page.jsx';
import { Button, Section, TextLink } from '../components/sections.jsx';
import { BarTitle } from '../components/ssh/bar.jsx';
import ServerDirectory from '../components/ssh/ServerDirectory.jsx';
import SshSignIn from '../components/ssh/SshSignIn.jsx';
import Workspace from '../components/ssh/Workspace.jsx';
import Table from '../components/Table.jsx';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { freeName, hasRoom, showServer } from '../utils/workspaceLayout.js';
import { isValidVmRoute } from '../utils/apiPath.js';
import { usePhone, useUncovered } from '../utils/touchDevice.js';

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
  useDocumentTitle(current ? `${current.name}, SSH` : 'SSH workspaces', !minimized);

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
      if (!verify) toast.error('Could not load your VMs.');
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
    if (!await confirm({ title: `Delete ${project.name}?`, message: 'Its layout and its preset are gone then. Your VMs and their tmux sessions keep running.', confirmLabel: 'Delete', danger: true })) return;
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
  const phone = usePhone();
  const place = async (id, files) => {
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
  const openPlain = (nodeRef, vmid, files) => navigate(`/ssh/${nodeRef}/${vmid}${files ? '?view=files' : ''}`, { replace: true, state: { beside: true } });
  const openWanted = useEffectEvent(({ nodeRef, vmid, files }) => {
    const vm = vms.find((item) => item.nodeRef === nodeRef && item.vmid === vmid);
    // Workspaces are for one's own VMs. Any other has its console on a page, and so has
    // one that does not fit into the workspace that is open, which stays connected.
    if (!vm || (current && !hasRoom(current.layout, vm.id))) openPlain(nodeRef, vmid, files);
    else if (vm.id) place(vm.id, files);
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
    place(id, setup.files);
  };
  const refreshing = directoryState === 'checking' || directoryState === 'refreshing';
  // Only an already mounted workspace may keep the previous directory while
  // checking access. Never expose those cached entries on the project list.
  const frame = (children) => <Layout><Page title="SSH workspaces" about="Consoles of several VMs next to each other. Go on where you were, or open a VM.">{children}</Page></Layout>;
  if (error || (directoryState === 'failed' && (!vms || !current))) {
    return frame(<Callout tone="danger" role="alert" title={error || 'Could not load your VMs.'} actions={<Button size="small" onClick={() => window.location.reload()}>Reload</Button>} />);
  }
  const waiting = !projects || !vms || (!current && !verified);
  if (wanted ? waiting || (!current && !setup) : waiting && workspaceId) return <div role="status" className="p-6 text-sm text-gray-400">{wanted ? 'Opening the console…' : 'Opening the workspace…'}</div>;
  if (waiting) return frame(<Loading label="Loading your workspaces…" rows={5} />);
  const directory = { vms, refresh: () => refresh(!verified), refreshing, verified };
  // While somebody signs in to a new server, the workspace waits behind it.
  const signIn = setup && (
    <div className="flex h-dvh flex-col bg-gray-950" style={uncovered}>
      <div className={`flex min-h-9 shrink-0 items-center border-b border-gray-800 bg-gray-900 ${phone ? '' : 'px-2'}`}>
        <BarTitle phone={phone} name={setup.vm.name} onBack={() => navigate(-1)} />
      </div>
      <div className="min-h-0 flex-1"><SshSignIn vm={setup.vm} onSaved={signedIn} /></div>
    </div>
  );
  if (current) return <>{signIn}<Workspace key={current.id} project={current} onSaved={saved} directory={directory}
    minimized={minimized || !!setup} onMinimize={(to) => onMinimize(current, to)} onNotice={onNotice} onLive={onLive}
    request={asked} onRequestDone={askedDone} login={login} onLoginUsed={loginUsed} /></>;
  if (signIn) return signIn;

  const names = (project) => project.layout.servers.map((s) => vms.find((vm) => vm.id === s.id)?.name || 'not available').join(', ');
  return (
    <Layout>
      <Page
        title="SSH workspaces" about="Consoles of several VMs next to each other. Go on where you were, or open a VM."
        actions={<Button kind="primary" disabled={busy} onClick={() => setName('')}>New workspace</Button>}
      >
        {workspaceId && <Callout tone="warning" role="alert">That workspace does not exist any more.</Callout>}
        {projects.length > 0 && (
          <Section title="Saved workspaces">
            <Table
              label="Saved workspaces" rows={projects}
              columns={[
                { key: 'name', title: 'Name', render: (project) => <TextLink to={`/ssh/${project.id}`}>{project.name}</TextLink> },
                { key: 'servers', title: 'VMs', render: (project) => names(project) || 'None yet' },
              ]}
              actions={(project) => <>
                <Button size="small" to={`/ssh/${project.id}`} aria-label={`Resume ${project.name}`}>Resume</Button>
                {project.preset && <Button size="small" disabled={busy} aria-label={`From preset: ${project.name}`} title="With the VMs and tabs you saved as its preset" onClick={() => resume(project, project.preset)}>From preset</Button>}
                <Button size="small" kind="danger" disabled={busy} aria-label={`Delete ${project.name}`} onClick={() => remove(project)}>Delete</Button>
              </>}
            />
          </Section>
        )}
        <ServerDirectory {...directory} open={open} busy={busy} />
      </Page>
      {name !== null && (
        <Modal
          title="New workspace" size="sm" onClose={() => setName(null)} onSubmit={() => create(name.trim(), { active: null, servers: [] })}
          actions={<><Button onClick={() => setName(null)}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!name.trim()}>Create workspace</Button></>}
        >
          <Field label="Name"><Input autoFocus required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} placeholder="Storefront" /></Field>
        </Modal>
      )}
    </Layout>
  );
}
