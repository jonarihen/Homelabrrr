import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api.js';
import { Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import AddMember from '../../components/members/AddMember.jsx';
import Invites from '../../components/members/Invites.jsx';
import ManageMember from '../../components/members/ManageMember.jsx';
import Page from '../../components/Page.jsx';
import { Button, TextLink } from '../../components/sections.jsx';
import { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import When from '../../components/When.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { namedPermissions } from '../../utils/permissionDefs.js';

const NOTHING = { users: [], vms: [], networks: [], roles: [], invites: [] };

export default function UsersPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user: me } = useAuth();
  const isAdmin = !!me?.isAdmin;
  // Links to other people's VMs are for those who can open them.
  const seesEveryVm = !!(isAdmin || me?.permissions?.seeAllVms || me?.permissions?.canOperateAllVms);
  const [data, setData] = useState(null);
  const [usage, setUsage] = useState({});
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [managed, setManaged] = useState(null);
  const { users, vms, networks, roles, invites } = data || NOTHING;
  const mayManage = (user) => isAdmin || !user.is_admin;

  const load = async () => {
    try {
      const [u, v, n, r, i] = await Promise.all([
        api.get('/admin/users'),
        api.get('/admin/vms'),
        // Somebody who manages members but not networks may not read these.
        api.get('/admin/vlans').catch(() => ({ data: [] })),
        api.get('/admin/roles'),
        api.get('/admin/invites'),
      ]);
      setData({ users: u.data, vms: v.data, networks: n.data, roles: r.data.roles || [], invites: i.data || [] });
      setError(null);
    } catch (err) {
      setError(err);
    }
    // Asks every host, so the list does not wait for it.
    api.get('/admin/user-usage').then((reply) => setUsage(reply.data || {})).catch(() => {});
  };
  useEffect(() => { load(); }, []);

  // A name elsewhere in the portal leads here: /admin/users?user=12
  const [params, setParams] = useSearchParams();
  const asked = params.get('user');
  useEffect(() => {
    const user = data?.users.find((entry) => String(entry.id) === asked);
    if (user && (isAdmin || !user.is_admin)) setManaged(user);
  }, [asked, data, isAdmin]);
  const askedToAdd = params.has('add');
  useEffect(() => { if (askedToAdd && data) setAdding(true); }, [askedToAdd, data]);
  const close = (forget) => () => { forget(); setParams({}, { replace: true }); };

  const remove = async ({ id, username }) => {
    if (!await confirm({
      title: `Delete ${username}?`,
      message: 'The account is gone for good. Their VMs and networks stay, and belong to nobody.',
      confirmLabel: 'Delete member',
      danger: true,
    })) return;
    try {
      await api.delete(`/admin/users/${id}`);
      toast.success(`Deleted ${username}.`);
      load();
    } catch (err) { toast.error(err.response?.data?.error || `${username} could not be deleted.`); }
  };
  const unlock = async ({ id, username }) => {
    try {
      await api.post(`/admin/users/${id}/unlock`);
      toast.success(`${username} can sign in again.`);
      load();
    } catch (err) { toast.error(err.response?.data?.error || `${username} could not be unlocked.`); }
  };

  const columns = [
    {
      key: 'username', title: 'Name', sort: (user) => user.username,
      render: (user) => (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          {user.username}
          {user.locked && <Tag tone="danger" title="Too many wrong passwords">Locked</Tag>}
          {user.twoFactorEnabled ? <Tag title="Signs in with two-factor sign-in">2FA</Tag> : user.require2fa && <Tag tone="warning" title="Two-factor sign-in is required, but not set up yet">2FA missing</Tag>}
        </span>
      ),
    },
    {
      key: 'role', title: 'Role', className: 'md:block md:min-w-44', sort: (user) => (user.is_admin ? 'Administrator' : user.role_name),
      render: (user) => <>
        <span className="text-gray-100">{user.is_admin ? 'Administrator' : user.role_name || 'No role'}</span>
        <span className="mt-0.5 block text-xs text-gray-400"><Allowed user={user} role={roles.find((role) => role.id === user.role_id)} /></span>
      </>,
    },
    {
      key: 'vms', title: 'VMs', sort: (user) => user.vm_count,
      render: (user) => (user.vm_count > 0 && seesEveryVm
        ? <TextLink to={`/dashboard?search=${encodeURIComponent(user.username)}`} aria-label={`${user.vm_count} ${user.vm_count === 1 ? 'VM' : 'VMs'} of ${user.username}`}>{user.vm_count}</TextLink>
        : user.vm_count),
    },
    { key: 'usage', title: 'In use', render: (user) => inUse(usage[user.id], user, roles.find((role) => role.id === user.role_id)) },
    { key: 'created', title: 'Since', sort: (user) => new Date(user.created_at), render: (user) => <When at={user.created_at} className="whitespace-nowrap" /> },
  ];

  return (
    <Page title="Members" about="Who can sign in, what they may do, and which VMs are theirs." actions={<Button kind="primary" onClick={() => setAdding(true)} disabled={!data}>Add member</Button>}>
      <ErrorCallout error={error} fallback="The members could not be loaded." />
      {!data && !error && <Loading label="Loading the members…" rows={5} />}
      {data && <>
        <Table label="Members" columns={columns} rows={users} sortBy={{ key: 'username', desc: false }} actions={(user) => (mayManage(user) ? <>
          {user.locked && <Button size="small" onClick={() => unlock(user)}>Unlock</Button>}
          <Button size="small" onClick={() => setManaged(user)}>Manage</Button>
          <Button size="small" kind="danger" onClick={() => remove(user)}>Delete</Button>
        </> : <span className="text-xs text-gray-400">Only for administrators</span>)} />
        <Invites invites={invites} onChanged={load} />
      </>}

      {adding && <AddMember currentUser={me} roles={roles} networks={networks} vms={vms} invites={invites} onChanged={load} onClose={close(() => setAdding(false))} />}
      {managed && <ManageMember currentUser={me} user={managed} vms={vms} networks={networks} roles={roles} invites={invites} usage={usage[managed.id]} onClose={close(() => { setManaged(null); load(); })} />}
    </Page>
  );
}

/** What somebody may do: in full when it is little, else what weighs most. */
function Allowed({ user, role }) {
  if (user.is_admin) return 'Everything, on every VM';
  const given = namedPermissions(role ? role.permissions : Object.keys(user).filter((key) => /^(can|see)_/.test(key) && user[key] === true));
  if (given.length === 0) return 'Only their own VMs';
  const names = given.map((perm) => perm.label).join(', ');
  return given.length < 3 ? names : <span title={names}>{(given.find((perm) => perm.danger) || given[0]).label} and {given.length - 1} more</span>;
}

/** "24 of 64 GB memory", in red when nothing is left of it. */
function inUse(usage, user, role) {
  if (!usage?.vmCount) return null;
  return [['cores', 'max_cores', 'cores'], ['memoryGb', 'max_memory_gb', 'GB memory'], ['diskGb', 'max_storage_gb', 'GB storage']].map(([key, column, unit], at) => {
    const limit = user[column] ?? role?.[column];
    return <span key={key}>{at > 0 && ', '}<span className={limit != null && usage[key] >= limit ? 'text-red-400' : ''}>{usage[key]}{limit != null && ` of ${limit}`} {unit}</span></span>;
  });
}
