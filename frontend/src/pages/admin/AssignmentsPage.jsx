import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import MigrateVMModal from '../../components/MigrateVMModal.jsx';
import Page from '../../components/Page.jsx';
import { Tag } from '../../components/Status.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import Table from '../../components/Table.jsx';
import { Segmented } from '../../components/Tabs.jsx';
import { Button, TextLink } from '../../components/sections.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { displayNode, routeNode, vmIdentityKey } from '../../utils/nodeRef.js';
import Migrations from './assignments/Migrations.jsx';
import TagSync from './assignments/TagSync.jsx';

const nameOf = (vm) => vm.name || `VM ${vm.vmid}`;
// Those of nobody first, then member by member.
const byOwner = (a, b) => (a.assignment?.username ?? '').localeCompare(b.assignment?.username ?? '') || (a.vmid ?? 0) - (b.vmid ?? 0);

/** Which member a VM belongs to. */
export default function AssignmentsPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = !!user?.isAdmin;
  const canOpenUsers = isAdmin || !!user?.permissions?.canManageUsers;
  const [vms, setVms] = useState(null);
  const [error, setError] = useState('');
  const [shown, setShown] = useState('all');
  const [claiming, setClaiming] = useState(''); // what the button says meanwhile
  const [migrateVm, setMigrateVm] = useState(null);
  const [migrations, setMigrations] = useState([]);
  const [hostCount, setHostCount] = useState(0);

  const load = useCallback(async () => {
    try { setVms((await api.get('/admin/vms')).data); setError(''); }
    catch (err) { setError(err.response?.data?.error || 'The VMs could not be loaded. Try again with Refresh.'); }
  }, []);
  const loadMigrations = useCallback(() => (isAdmin ? api.get('/migrate').then(({ data }) => setMigrations(data)).catch(() => {}) : undefined), [isAdmin]);

  useEffect(() => {
    load();
    loadMigrations();
    // Migrating needs a second REGISTERED host. Counting hosts that have VMs
    // would hide the button exactly when the target host is still empty.
    if (isAdmin) api.get('/admin/pve-hosts').then(({ data }) => setHostCount(data.length)).catch(() => {});
  }, [load, loadMigrations, isAdmin]);

  // Migrations run on the server, also after the dialog is closed.
  const migrating = migrations.some((migration) => migration.status === 'running');
  const followed = useRef(false);
  useEffect(() => {
    if (migrating) {
      followed.current = true;
      const timer = setInterval(loadMigrations, 5000);
      return () => clearInterval(timer);
    }
    if (followed.current) { followed.current = false; load(); } // the VM has moved
    return undefined;
  }, [migrating, loadMigrations, load]);

  const unassign = async (vm) => {
    const { assignment } = vm;
    if (!await confirm({
      title: `Take ${nameOf(vm)} away from ${assignment.username}?`,
      message: `VM ${vm.vmid} on ${displayNode(vm.node)} will no longer belong to ${assignment.username}. The VM itself is not changed.`,
      confirmLabel: 'Unassign',
      danger: true,
    })) return;
    try { await api.delete(`/admin/assignments/${assignment.id}`); load(); }
    catch (err) { toast.error(err.response?.data?.error || `Could not take ${nameOf(vm)} away. Try again.`); }
  };

  const assignToMe = (vm) => api.post('/admin/assignments', { userId: user.id, node: routeNode(vm), vmid: vm.vmid });
  const claim = async (vm) => {
    setClaiming('Claiming');
    try { await assignToMe(vm); await load(); }
    catch (err) { toast.error(err.response?.data?.error || `Could not claim ${nameOf(vm)}. Try again.`); }
    finally { setClaiming(''); }
  };
  const claimAll = async () => {
    if (!await confirm({ title: unassigned.length === 1 ? `Claim ${nameOf(unassigned[0])}?` : `Claim all ${unassigned.length} VMs?`, message: `Every VM that belongs to nobody is assigned to you, ${user.username}. You can unassign each of them again.`, confirmLabel: 'Claim' })) return;
    let failed = 0;
    for (const [i, vm] of unassigned.entries()) {
      setClaiming(`Claiming ${i + 1} of ${unassigned.length}`);
      try { await assignToMe(vm); } catch { failed += 1; }
    }
    setClaiming('');
    const done = unassigned.length - failed;
    const result = `${done} ${done === 1 ? 'VM belongs' : 'VMs belong'} to you now`;
    if (failed) toast.error(`${result}, ${failed} could not be claimed.`);
    else toast.success(`${result}.`);
    load();
  };

  const removeOldConfig = async (migration) => {
    const host = migration.sourceHostName || migration.sourceNodeName;
    if (!await confirm({ title: `Remove the old configuration of ${migration.name || `VM ${migration.vmid}`}?`, message: `The VM runs on its new host. Only its old configuration file on ${host} goes, and a copy of it stays there under /root/. Its disks are never touched.`, confirmLabel: 'Remove', danger: true })) return;
    try { await api.post(`/migrate/${migration.id}/cleanup-source`); loadMigrations(); }
    catch (err) { toast.error(err.response?.data?.error || 'Could not remove the old configuration. Try again.'); }
  };

  const unassigned = useMemo(() => (vms || []).filter((vm) => !vm.assignment).sort(byOwner), [vms]);
  const rows = useMemo(() => (shown === 'unassigned' ? unassigned : (vms || []).filter((vm) => shown === 'all' || vm.assignment).sort(byOwner)), [vms, unassigned, shown]);
  const canMigrate = isAdmin && (hostCount > 1 || new Set((vms || []).map((vm) => vm.hostId).filter(Boolean)).size > 1);

  return (
    <Page
      title="Assignments"
      about={<>Which member each VM belongs to. To give one to somebody, open the member under {canOpenUsers ? <TextLink to="/admin/users">Users</TextLink> : 'Users'}.</>}
      actions={<>
        {/* The server lets nobody but an administrator give a VM to themselves. */}
        {isAdmin && unassigned.length > 0 && <Button onClick={claimAll} busy={!!claiming}>{claiming || 'Claim all unassigned'}</Button>}
        <Button onClick={() => { load(); loadMigrations(); }}>Refresh</Button>
      </>}
    >
      <ErrorCallout error={error} />
      <Migrations migrations={migrations} onCleanup={removeOldConfig} />

      {!vms && !error && <Loading label="Loading the VMs…" rows={6} />}
      {vms && (
        <div className="space-y-3">
          <Segmented label="VMs to show" value={shown} onChange={setShown} options={[
            { value: 'all', label: 'All', count: vms.length },
            { value: 'unassigned', label: 'Unassigned', count: unassigned.length },
            { value: 'assigned', label: 'Assigned', count: vms.length - unassigned.length },
          ]} />
          <Table
            label="VMs" rows={rows} rowKey={vmIdentityKey}
            empty={vms.length ? <Empty title={shown === 'unassigned' ? 'Every VM belongs to somebody' : 'No VM belongs to anybody yet'} /> : <Empty title="No VMs">The hosts that the portal knows have none.</Empty>}
            columns={[
              { key: 'name', title: 'VM', sort: nameOf, render: (vm) => <>{nameOf(vm)}{vm.template ? <Tag className="ml-2 font-normal">template</Tag> : null}</> },
              { key: 'vmid', title: 'Node and ID', mono: true, className: 'whitespace-nowrap', sort: (vm) => vm.vmid, render: (vm) => `${displayNode(vm.node)} / ${vm.vmid}` },
              { key: 'status', title: 'State', sort: (vm) => vm.status, render: (vm) => <StatusBadge status={vm.status} /> },
              {
                key: 'owner', title: 'Belongs to', sort: (vm) => vm.assignment?.username,
                render: ({ assignment }) => (!assignment ? 'Nobody' : canOpenUsers ? <TextLink to={`/admin/users?user=${assignment.user_id}`}>{assignment.username}</TextLink> : assignment.username),
              },
            ]}
            actions={(vm) => <>
              {canMigrate && <Button size="small" title="Move this VM to another Proxmox host" disabled={migrations.some((migration) => migration.status === 'running' && migration.vmid === vm.vmid)} onClick={() => setMigrateVm(vm)}>Migrate</Button>}
              {vm.assignment ? <Button size="small" onClick={() => unassign(vm)}>Unassign</Button>
                : isAdmin && <Button size="small" title="Assign this VM to yourself" disabled={!!claiming} onClick={() => claim(vm)}>Claim</Button>}
            </>}
          />
        </div>
      )}

      <TagSync />

      {migrateVm && <MigrateVMModal vm={migrateVm} onClose={() => { setMigrateVm(null); loadMigrations(); load(); }} onDone={() => { loadMigrations(); load(); }} />}
    </Page>
  );
}
