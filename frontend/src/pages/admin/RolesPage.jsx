import { useEffect, useMemo, useState } from 'react';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { FieldGroup, Input, Select, Textarea } from '../../components/Field.jsx';
import { ChangeList, Choice, HighRisk, LimitFields, PermissionNames, Permissions } from '../../components/members/parts.jsx';
import Modal from '../../components/Modal.jsx';
import Page from '../../components/Page.jsx';
import { Button, Row, Rows } from '../../components/sections.jsx';
import { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard.js';
import { limitsText } from '../../utils/memberForm.js';
import { PERM_GROUPS, isDangerPerm, isKnownPerm } from '../../utils/permissionDefs.js';
import { QUOTA_FIELDS, diffRole, invalidRoleQuotaKeys, roleMatchesQuery } from '../../utils/roleDiff.js';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (people) => people.map((user) => user.username).join(', ');

export default function RolesPage() {
  const { user: me } = useAuth();
  const isAdmin = !!me?.isAdmin;
  const mayReadLog = isAdmin || !!me?.permissions?.canViewAuditLog;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [dialog, setDialog] = useState(null); // { kind, role } or { kind: 'edit', prefill }
  const [open, setOpen] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const roles = useMemo(() => data?.roles || [], [data]);

  const load = async () => {
    try { setData((await api.get('/admin/roles')).data); setError(null); }
    catch (err) { setError(err); }
  };
  useEffect(() => { load(); }, []);

  const visible = useMemo(() => roles.filter((role) => roleMatchesQuery(role, query)), [roles, query]);
  const toggle = (id) => setOpen((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const close = () => setDialog(null);

  return (
    <Page
      title="Roles" about="A role is a set of permissions and limits. Changing it changes everybody who has it."
      actions={<>
        {roles.length > 1 && <Button onClick={() => setDialog({ kind: 'compare' })}>Compare</Button>}
        {isAdmin && <Button onClick={() => setDialog({ kind: 'import' })}>Import</Button>}
        {isAdmin && <Button kind="primary" onClick={() => setDialog({ kind: 'edit' })}>New role</Button>}
      </>}
    >
      <ErrorCallout error={error} fallback="The roles could not be loaded." />
      {!data && !error && <Loading label="Loading the roles…" />}
      {roles.length > 0 && <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or permission" aria-label="Filter roles" className="sm:max-w-80" />}
      {data && (
        <Table
          label="Roles" rows={visible}
          empty={<Empty title={query ? `No role matches “${query}”` : 'No roles yet'} />}
          columns={[
            {
              key: 'name', title: 'Role',
              render: (role) => <>
                <span className="inline-flex flex-wrap items-center gap-2">{role.name}{role.builtIn && <Tag>built-in</Tag>}</span>
                {role.description && <span className="mt-0.5 block text-xs font-normal text-gray-400">{role.description}</span>}
              </>,
            },
            {
              key: 'allows', title: 'Allows',
              render: (role) => (
                <span className="inline-flex flex-wrap items-center gap-2 max-md:justify-end">
                  <Button size="small" kind="quiet" className="md:-ml-2.5" aria-expanded={open.has(role.id)} onClick={() => toggle(role.id)}>
                    {role.permissions.length === 0 ? 'No permissions' : count(role.permissions.length, 'permission')}
                    <svg aria-hidden="true" className={`h-3 w-3 ${open.has(role.id) ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" /></svg>
                  </Button>
                  {role.permissions.some(isDangerPerm) && <HighRisk />}
                </span>
              ),
            },
            { key: 'limits', title: 'Limits', render: (role) => limitsText(role) || 'None' },
            {
              key: 'members', title: 'Given to',
              render: (role) => <Button size="small" className="whitespace-nowrap" onClick={() => setDialog({ kind: 'holders', role })} aria-label={`${count(role.userCount, 'member')} with the role ${role.name}`}>{role.userCount === 0 ? 'Nobody' : count(role.userCount, 'member')}</Button>,
            },
          ]}
          actions={isAdmin ? (role) => <>
            <Button size="small" onClick={() => setDialog({ kind: 'edit', role })}>Manage</Button>
            <Button size="small" onClick={() => setDialog({ kind: 'clone', role })}>Clone</Button>
            {!role.builtIn && <Button size="small" kind="danger" onClick={() => setDialog({ kind: 'delete', role })}>Delete</Button>}
          </> : undefined}
          detail={(role) => open.has(role.id) && (
            <div className="space-y-4">
              <PermissionNames keys={role.permissions} />
              <div className="flex flex-wrap gap-2">
                <Button size="small" onClick={() => exportRole(role)}>Export</Button>
                {mayReadLog && <>
                  <Button size="small" to={`/admin/audit-log?targetRef=${encodeURIComponent(`role:${role.id}`)}&label=${encodeURIComponent(role.name)}`}>History</Button>
                  <Button size="small" to={`/admin/audit-log?target=${encodeURIComponent(role.name)}&legacy=true&label=${encodeURIComponent(role.name)}`} title="Entries from before roles were recorded by number. They may be about an earlier role with this name.">Older history</Button>
                </>}
              </div>
            </div>
          )}
        />
      )}

      {dialog?.kind === 'edit' && <RoleModal role={dialog.role} prefill={dialog.prefill} onClose={close} onSaved={load} />}
      {dialog?.kind === 'clone' && <CloneRoleModal source={dialog.role} onClose={close} onSaved={load} />}
      {dialog?.kind === 'holders' && <HoldersModal role={dialog.role} isAdmin={isAdmin} onClose={close} onChanged={load} />}
      {dialog?.kind === 'delete' && <DeleteRoleModal role={dialog.role} roles={roles} onClose={close} onDeleted={load} />}
      {dialog?.kind === 'compare' && <CompareRolesModal roles={roles} onClose={close} />}
      {dialog?.kind === 'import' && <ImportRoleModal permissionKeys={data?.permissionKeys || []} onClose={close} onImported={(prefill) => setDialog({ kind: 'edit', prefill })} />}
    </Page>
  );
}

function exportRole(role) {
  const payload = {
    kind: 'homelabrrr-role',
    version: 1,
    name: role.name,
    description: role.description || '',
    permissions: [...role.permissions].sort(),
    maxCores: role.max_cores,
    maxMemoryGb: role.max_memory_gb,
    maxStorageGb: role.max_storage_gb,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `role-${role.name.replace(/[^a-z0-9-_]+/gi, '_')}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

// Makes a role, or changes `role`. `prefill` is a new one from an import. Both end
// with a review, in the same dialog.
function RoleModal({ role, prefill, onClose, onSaved }) {
  const confirm = useConfirm();
  const toast = useToast();
  const editing = !!role;
  const initial = useMemo(() => {
    const seed = role || prefill;
    return {
      name: seed?.name || '',
      description: seed?.description || '',
      permissions: [...(seed?.permissions || [])].sort(),
      ...Object.fromEntries(QUOTA_FIELDS.map(({ key, column }) => [key, seed?.[column] ?? seed?.[key] ?? ''])),
    };
  }, [role, prefill]);
  const [form, setForm] = useState(() => ({ ...initial, permissions: new Set(initial.permissions) }));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [holders, setHolders] = useState([]);

  const set = (part) => setForm((current) => ({ ...current, ...part }));
  const give = (keys, on) => setForm((current) => {
    const permissions = new Set(current.permissions);
    for (const key of keys) if (on) permissions.add(key); else permissions.delete(key);
    return { ...current, permissions };
  });
  const draft = { ...form, permissions: [...form.permissions].sort() };
  const unknown = draft.permissions.filter((key) => !isKnownPerm(key));
  const badLimits = invalidRoleQuotaKeys(form);
  const changes = diffRole(editing ? role : null, draft);
  const dirty = editing ? changes.length > 0 : !!prefill || JSON.stringify(draft) !== JSON.stringify(initial);

  const discardQuestion = { title: editing ? `Discard the changes to ${role.name}?` : 'Discard this new role?', message: 'Nothing has been saved yet.', confirmLabel: 'Discard', danger: true };
  useUnsavedChangesGuard(dirty && !busy, discardQuestion);
  const close = async () => { if (!dirty || busy || await confirm(discardQuestion)) onClose(); };

  const review = async () => {
    setError(null);
    if (editing) {
      setBusy(true);
      try { setHolders((await api.get(`/admin/roles/${role.id}/users`)).data); }
      catch (err) { setError(err); return; }
      finally { setBusy(false); }
    }
    setReviewing(true);
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      // With the number of members who were shown: the server refuses if it is another one by now.
      if (editing) await api.put(`/admin/roles/${role.id}`, { ...draft, expectedHolders: holders.length });
      else await api.post('/admin/roles', draft);
      toast.success(editing ? `Saved ${count(changes.length, 'change')} to the role ${draft.name.trim()}.` : `The role ${draft.name.trim()} is ready. Give it to members under Members.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(err);
      setReviewing(false);
      setBusy(false);
    }
  };

  // The keys keep the Save button from being the Review button that was just pressed.
  if (reviewing) {
    return (
      <Modal title={editing ? `Review changes to ${role.name}` : 'Review the new role'} onClose={() => setReviewing(false)} onSubmit={save} actions={<>
        <Button key="back" onClick={() => setReviewing(false)}>Back</Button>
        <Button key="save" type="submit" kind="primary" busy={busy}>{editing ? `Save ${count(changes.length, 'change')}` : 'Create role'}</Button>
      </>}>
        {editing && (holders.length > 0
          ? <Callout tone="warning" title={`${count(holders.length, 'member has', 'members have')} this role`}>{listed(holders)}. What they may do and their limits change with it. Administrators may do everything either way.</Callout>
          : <Callout>Nobody has this role yet.</Callout>)}
        <ChangeList changes={changes} />
      </Modal>
    );
  }

  const fixed = editing && role.builtIn;
  return (
    <Modal title={editing ? `Role ${role.name}` : 'New role'} onClose={close} onSubmit={review} size="lg" actions={<>
      <Button key="cancel" onClick={close}>Cancel</Button>
      <Button key="review" type="submit" kind="primary" busy={busy} disabled={badLimits.length > 0 || (editing && changes.length === 0)}>{editing && changes.length > 0 ? `Review ${count(changes.length, 'change')}` : editing ? 'Review changes' : 'Review role'}</Button>
    </>}>
      <div className="space-y-6">
        <ErrorCallout error={error} fallback="The role could not be saved." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" hint={fixed && 'This role comes with the portal, so its name stays.'}>
            <Input required value={form.name} disabled={fixed} onChange={(event) => set({ name: event.target.value })} autoFocus={!editing} />
          </Field>
          <Field label="Description" optional={!fixed}>
            <Input value={form.description} disabled={fixed} onChange={(event) => set({ description: event.target.value })} />
          </Field>
        </div>
        <Permissions has={(key) => form.permissions.has(key)} onChange={(key, on) => give([key], on)} onAll={give}
          mark={editing ? (key) => (role.permissions.includes(key) === form.permissions.has(key) ? '' : form.permissions.has(key) ? 'Added' : 'Taken away') : undefined} />
        {unknown.length > 0 && (
          <FieldGroup title="Permissions this version does not know" about="The role cannot be saved with them.">
            <Rows>{unknown.map((key) => <Row key={key} title={<span className="font-mono">{key}</span>}><Button size="small" kind="danger" onClick={() => give([key], false)} aria-label={`Remove ${key}`}>Remove</Button></Row>)}</Rows>
          </FieldGroup>
        )}
        <FieldGroup title="Limits" about="For all VMs of a member together. Empty is no limit. A limit set for one member counts instead of that of the role.">
          <LimitFields values={form} onChange={(key, value) => set({ [key]: value })} invalid={badLimits} />
        </FieldGroup>
      </div>
    </Modal>
  );
}

function CloneRoleModal({ source, onClose, onSaved }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const clone = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/admin/roles/${source.id}/clone`, name.trim() ? { name: name.trim() } : {});
      toast.success(`Made a copy of ${source.name}.`);
      onSaved();
      onClose();
    } catch (err) { setError(err); setBusy(false); }
  };
  return (
    <Modal title={`Clone ${source.name}`} size="sm" onClose={onClose} onSubmit={clone} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={busy}>Clone role</Button>
    </>}>
      <p className="text-[13px] text-gray-400">Copies its permissions and limits into a new role. Members stay with {source.name}.</p>
      <Field label="Name of the new role" optional><Input value={name} onChange={(event) => setName(event.target.value)} placeholder={`${source.name} (copy)`} autoFocus /></Field>
      <ErrorCallout error={error} fallback="The role could not be cloned." />
    </Modal>
  );
}

function HoldersModal({ role, isAdmin, onClose, onChanged }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [holders, setHolders] = useState(null);
  const [users, setUsers] = useState([]);
  const [chosen, setChosen] = useState(() => new Set());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [have, all] = await Promise.all([api.get(`/admin/roles/${role.id}/users`), isAdmin ? api.get('/admin/users') : { data: [] }]);
      setHolders(have.data);
      setUsers(all.data || []);
    } catch (err) { setError(err); }
  };
  useEffect(() => { load(); }, [role.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const others = users.filter((user) => !holders?.some((holder) => holder.id === user.id));
  const assign = async () => {
    const people = others.filter((user) => chosen.has(user.id));
    const moving = people.filter((user) => user.role_id);
    if (!await confirm({
      title: `Give ${role.name} to ${count(people.length, 'member')}?`, confirmLabel: 'Give role',
      message: `${listed(people)}.${moving.length ? `\n\n${listed(moving)} ${moving.length === 1 ? 'loses' : 'lose'} the role ${moving.length === 1 ? 'they have' : 'each of them has'} now.` : ''}`,
    })) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/admin/roles/${role.id}/assign`, { userIds: [...chosen] });
      toast.success(`${count(people.length, 'member has', 'members have')} the role ${role.name} now.`);
      setChosen(new Set());
      await load();
      onChanged();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={`Members with the role ${role.name}`} onClose={onClose} actions={<>
      <Button onClick={onClose}>Done</Button>
      {isAdmin && others.length > 0 && <Button kind="primary" onClick={assign} busy={busy} disabled={chosen.size === 0}>{chosen.size > 0 ? `Give it to ${count(chosen.size, 'member')}` : 'Give it to members'}</Button>}
    </>}>
      <ErrorCallout error={error} fallback="The members could not be loaded." />
      {!holders && !error && <Loading label="Loading the members…" rows={2} />}
      {holders?.length === 0 && <p className="text-[13px] text-gray-400">Nobody has this role.</p>}
      {holders?.length > 0 && (
        <Rows>
          {holders.map((user) => <Row key={user.id} title={user.username}>{user.is_admin && <Tag>administrator</Tag>}<Button size="small" to={`/admin/users?user=${user.id}`} aria-label={`Manage ${user.username}`}>Manage</Button></Row>)}
        </Rows>
      )}
      {isAdmin && others.length > 0 && (
        <FieldGroup title="Give it to others">
          <Rows className="max-h-64 overflow-y-auto">
            {others.map((user) => (
              <Choice key={user.id} label={user.username} hint={user.role_name && `Has the role ${user.role_name} now`} checked={chosen.has(user.id)}
                onChange={(event) => { const on = event.target.checked; setChosen((current) => { const next = new Set(current); if (on) next.add(user.id); else next.delete(user.id); return next; }); }} />
            ))}
          </Rows>
        </FieldGroup>
      )}
    </Modal>
  );
}

function DeleteRoleModal({ role, roles, onClose, onDeleted }) {
  const toast = useToast();
  const [moveTo, setMoveTo] = useState('');
  const [holders, setHolders] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const others = roles.filter((entry) => entry.id !== role.id);
  const target = others.find((entry) => String(entry.id) === moveTo);

  const loadHolders = async () => {
    try { setHolders((await api.get(`/admin/roles/${role.id}/users`)).data); }
    catch (err) { setError(err); }
  };
  useEffect(() => { loadHolders(); }, [role.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.delete(`/admin/roles/${role.id}`, { params: { expectedHolders: holders.length, ...(moveTo ? { reassignTo: moveTo } : {}) } });
      toast.success(`Deleted the role ${role.name}.`);
      onDeleted();
      onClose();
    } catch (err) {
      setError(err);
      if (err.response?.status === 409) await loadHolders(); // somebody got or lost it meanwhile
      setBusy(false);
    }
  };

  return (
    <Modal title={`Delete the role ${role.name}?`} size="sm" onClose={onClose} actions={<>
      <Button onClick={onClose} autoFocus>Cancel</Button>
      <Button kind="destroy" onClick={remove} busy={busy} disabled={!holders}>Delete role</Button>
    </>}>
      {!holders && !error && <Loading label="Looking who has this role…" rows={1} />}
      {holders?.length === 0 && <p className="text-[13px] text-gray-400">Nobody has this role.</p>}
      {holders?.length > 0 && <>
        <p className="text-[13px] text-gray-400"><span className="text-gray-100">{count(holders.length, 'member has', 'members have')} this role</span>: {listed(holders)}.</p>
        <Field label="Give them instead" hint={target ? `They get the permissions and limits of ${target.name}.` : 'They keep the permissions and limits that were set for them alone.'}>
          <Select value={moveTo} onChange={(event) => setMoveTo(event.target.value)}>
            <option value="">No role</option>
            {others.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </Select>
        </Field>
      </>}
      <ErrorCallout error={error} fallback="The role could not be deleted." />
    </Modal>
  );
}

function CompareRolesModal({ roles, onClose }) {
  const [ids, setIds] = useState([String(roles[0]?.id ?? ''), String(roles[1]?.id ?? '')]);
  const pair = ids.map((id) => roles.find((role) => String(role.id) === id));
  const rows = [
    ...PERM_GROUPS.flatMap((group) => group.perms).map((perm) => ({ key: perm.key, label: perm.label, danger: perm.danger, values: pair.map((role) => (role?.permissions.includes(perm.key) ? 'Yes' : 'No')) })),
    ...QUOTA_FIELDS.map(({ key, column, label, unit }) => ({ key, label, values: pair.map((role) => (role?.[column] == null ? 'None' : `${role[column]}${unit}`)) })),
  ].map((row) => ({ ...row, differs: row.values[0] !== row.values[1] }));
  const different = rows.filter((row) => row.differs).length;

  return (
    <Modal title="Compare roles" onClose={onClose} size="lg" actions={<Button onClick={onClose}>Done</Button>}>
      <div className="grid grid-cols-2 gap-4">
        {['One role', 'The other'].map((label, at) => (
          <Field key={label} label={label}>
            <Select value={ids[at]} onChange={(event) => setIds(ids.map((id, index) => (index === at ? event.target.value : id)))}>
              {roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </Select>
          </Field>
        ))}
      </div>
      <p role="status" className="text-[13px] text-gray-400">{different === 0 ? 'They allow the same.' : `${count(different, 'difference')}, first in the list.`}</p>
      <Table
        label="Comparison" rowKey="key" rows={rows.toSorted((a, b) => b.differs - a.differs)} rowClass={(row) => (row.differs ? 'bg-gray-800' : '')}
        columns={[
          { key: 'label', title: 'Permission or limit', render: (row) => <span className="inline-flex flex-wrap items-center gap-2">{row.label}{row.danger && <HighRisk />}</span> },
          ...pair.map((role, at) => ({ key: `role${at}`, title: role?.name, render: (row) => row.values[at] })),
        ]}
      />
    </Modal>
  );
}

function ImportRoleModal({ permissionKeys, onClose, onImported }) {
  const confirm = useConfirm();
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const read = async () => {
    setError('');
    let data;
    try { data = JSON.parse(text); } catch { setError('This is not a file of an exported role.'); return; }
    if (!data || data.kind !== 'homelabrrr-role' || typeof data.name !== 'string' || !Array.isArray(data.permissions)) {
      setError('This is not a role from Homelabrrr. Use Export on the other portal.');
      return;
    }
    const known = new Set(permissionKeys);
    const wanted = data.permissions.filter((key) => typeof key === 'string');
    const unknown = wanted.filter((key) => !known.has(key));
    if (unknown.length && !await confirm({
      title: `Import without ${count(unknown.length, 'permission')}?`, message: `This portal does not know ${unknown.join(', ')}.`, confirmLabel: 'Import the rest',
    })) return;
    onImported({
      name: data.name,
      description: typeof data.description === 'string' ? data.description : '',
      permissions: wanted.filter((key) => known.has(key)),
      maxCores: data.maxCores ?? '',
      maxMemoryGb: data.maxMemoryGb ?? '',
      maxStorageGb: data.maxStorageGb ?? '',
    });
  };

  return (
    <Modal title="Import a role" onClose={onClose} onSubmit={read} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" disabled={!text.trim()}>Continue</Button>
    </>}>
      <p className="text-[13px] text-gray-400">A role that was exported from another Homelabrrr. You can look at it and change it before it is created.</p>
      <Field label="File"><Input type="file" accept="application/json,.json" onChange={async (event) => { const file = event.target.files?.[0]; if (file) setText(await file.text()); }} /></Field>
      <Field label="Or paste its content" error={error}><Textarea mono value={text} onChange={(event) => { setText(event.target.value); setError(''); }} rows={8} spellCheck="false" /></Field>
    </Modal>
  );
}
