import { useEffect, useMemo, useState } from 'react';
import api from '../../api.js';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { emptyMember, generatePassword, limitsText, mayGive, memberRequest, memberVms, missingNetworks } from '../../utils/memberForm.js';
import Callout from '../Callout.jsx';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Checkbox, FieldGroup, Input, Radio, Select } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button, Panel } from '../sections.jsx';
import MemberAdded from './MemberAdded.jsx';
import { LimitFields, NetworkChoices, Permissions, VmChoices } from './parts.jsx';

const WAYS = [
  ['link', 'Send a link', 'They open it and choose their own password. It works once.'],
  ['password', 'Set a password', 'You pass on the user name and the password.'],
];
const DAYS = [['1', 'for a day'], ['7', 'for a week'], ['30', 'for a month'], ['', 'until it is used']];
const PLAIN_TYPING = { autoComplete: 'off', autoCapitalize: 'off', spellCheck: 'false' };

/** Adds a member with everything they need: a way in, a role, networks, VMs, and a text to send. */
export default function AddMember({ currentUser, roles, networks, vms: allVms, invites, onChanged, onClose }) {
  const confirm = useConfirm();
  const [form, setForm] = useState(emptyMember);
  const [changed, setChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [made, setMade] = useState(null); // the server's answer, and what was asked

  const set = (part) => { setChanged(true); setForm((current) => ({ ...current, ...(typeof part === 'function' ? part(current) : part) })); };
  const may = mayGive(currentUser, form.way);
  const vms = useMemo(() => memberVms(allVms, invites), [allVms, invites]);
  const role = roles.find((entry) => String(entry.id) === form.roleId);
  // Which VMs are on which network. Asks Proxmox, so the form does not wait for it.
  const [usage, setUsage] = useState({});
  useEffect(() => {
    if (may.newNetwork) api.get('/admin/vlans/usage').then(({ data }) => setUsage(data || {})).catch(() => {});
  }, [may.newNetwork]);
  const missing = may.things ? missingNetworks(form, networks, usage) : [];

  const close = async () => {
    if (changed && !await confirm({ title: 'Discard this member?', message: 'Nothing has been created yet.', confirmLabel: 'Discard', danger: true })) return;
    onClose();
  };

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const { data } = await api.post(form.way === 'link' ? '/admin/invites' : '/admin/users', memberRequest(form, currentUser, vms));
      setMade({ ...data, way: form.way, asked: { username: form.username.trim(), password: form.password, push: !!(data.newNetwork && form.newNetwork?.push) } });
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
      onChanged(); // what is free may be different now, also after a refusal
    }
  };

  if (made) return <MemberAdded made={made} roles={roles} currentUser={currentUser} onClose={onClose} />;

  const toggleVm = (key, on) => set({ vmKeys: on ? [...form.vmKeys, key] : form.vmKeys.filter((other) => other !== key) });
  return (
    <Modal title="Add a member" onClose={close} size="lg" onSubmit={submit} actions={<>
      <Button onClick={close}>Cancel</Button>
      <Button type="submit" kind="primary" busy={saving}>{form.way === 'link' ? 'Create link' : 'Add member'}</Button>
    </>}>
      <div className="space-y-6">
        <FieldGroup title="How do they get in?">
          <div className="grid gap-4 sm:grid-cols-2">
            {WAYS.map(([way, title, about]) => <Radio key={way} name="way" value={way} checked={form.way === way} onChange={() => set({ way })} label={title} hint={about} />)}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="User name" optional={form.way === 'link'} hint={form.way === 'link' ? 'A suggestion, they can choose another one.' : 'Letters, digits, dot, dash and underscore.'}>
              <Input value={form.username} onChange={(event) => set({ username: event.target.value })} required={form.way === 'password'} autoFocus minLength={3} maxLength={64} {...PLAIN_TYPING} />
            </Field>
            {form.way === 'link' ? (
              <Field label="The link works">
                <Select value={form.days} onChange={(event) => set({ days: event.target.value })}>
                  {DAYS.map(([days, label]) => <option key={days} value={days}>{label}</option>)}
                </Select>
              </Field>
            ) : (
              <Field label="Password" hint="At least 12 characters. It is in the text you get at the end.">
                <div className="flex gap-2">
                  <Input mono className="min-w-0" value={form.password} onChange={(event) => set({ password: event.target.value })} required minLength={12} {...PLAIN_TYPING} />
                  <Button className="shrink-0 whitespace-nowrap" onClick={() => set({ password: generatePassword() })}>New one</Button>
                </div>
              </Field>
            )}
          </div>
        </FieldGroup>

        {may.role && <RoleGroup form={form} set={set} roles={roles} role={role} />}
        {may.things ? <>
          <NetworkGroup form={form} set={set} networks={networks} mayCreate={may.newNetwork} isAdmin={!!currentUser?.isAdmin} />
          <FieldGroup title="VMs" about={vms.some((vm) => !vm.owner) ? 'A VM belongs to one member. Free ones come first.' : 'Every VM belongs to somebody already.'}>
            <VmChoices vms={vms} chosen={(key) => form.vmKeys.includes(key)} onToggle={toggleVm} className="max-h-64 overflow-y-auto" />
          </FieldGroup>
          {missing.length > 0 && (
            <Callout tone="warning" role="status" actions={<Button size="small" onClick={() => set({ networkIds: [...form.networkIds, ...missing.map((network) => network.id)] })}>Give {missing.length === 1 ? 'the network' : 'the networks'} too</Button>}>
              {missing.map((network) => `${network.vms.join(' and ')} ${network.vms.length === 1 ? 'is' : 'are'} on the network ${network.name}.`).join(' ')} Without it they cannot connect to the VM from the portal.
            </Callout>
          )}
        </> : (
          <Callout>A link from you gives a basic account. To hand over networks and VMs as well, choose “Set a password” or ask an administrator.</Callout>
        )}

        <FieldGroup title="Security">
          <Checkbox checked={form.require2fa} onChange={(event) => set({ require2fa: event.target.checked })} label="Two-factor sign-in required" hint="They set it up with an app on their phone before they can do anything else." />
        </FieldGroup>

        <ErrorCallout error={error} fallback="The member could not be added." />
      </div>
    </Modal>
  );
}

function RoleGroup({ form, set, roles, role }) {
  const limits = limitsText(role);
  const chosen = Object.values(form.permissions).filter(Boolean).length;
  return (
    <FieldGroup title="What may they do?">
      <Checkbox checked={form.isAdmin} onChange={(event) => set({ isAdmin: event.target.checked })} label="Administrator" hint="May do everything, on every VM. Roles and limits do not apply." />
      {!form.isAdmin && <>
        <Field label="Role" hint={role && `${role.permissions.length} ${role.permissions.length === 1 ? 'permission' : 'permissions'}. ${limits ? `Limits: ${limits}.` : 'No limits.'}`}>
          <Select value={form.roleId} onChange={(event) => set({ roleId: event.target.value })}>
            <option value="">None, a basic account</option>
            {roles.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </Select>
        </Field>
        {!role && (
          <Fold title={`Single permissions${chosen ? `, ${chosen} chosen` : ''}`}>
            <Permissions has={(key) => !!form.permissions[key]} onChange={(key, on) => set({ permissions: { ...form.permissions, [key]: on } })} />
          </Fold>
        )}
        <Fold title={limits ? 'Other limits for this person' : 'Limits for this person'}>
          <LimitFields values={form.limits} onChange={(key, value) => set({ limits: { ...form.limits, [key]: value } })} role={role} />
        </Fold>
      </>}
    </FieldGroup>
  );
}

// Most new members need neither, so these wait behind a line.
function Fold({ title, children }) {
  return (
    <details>
      <summary className="cursor-pointer py-1 text-sm text-gray-400 hover:text-gray-100 pointer-coarse:py-3">{title}</summary>
      <div className="space-y-6 pb-2 pt-3">{children}</div>
    </details>
  );
}

function NetworkGroup({ form, set, networks, mayCreate, isAdmin }) {
  const { newNetwork, networkIds } = form;
  const [firewalls, setFirewalls] = useState([]);
  const start = async () => {
    set({ newNetwork: { name: form.username.trim() ? `${form.username.trim()}-lab` : '', tag: '', push: false } });
    const [next, walls] = await Promise.allSettled([api.get('/admin/vlans/next-tag'), api.get('/admin/firewalls')]);
    const found = walls.value?.data || [];
    setFirewalls(found);
    // Fills in what was not typed meanwhile.
    set(({ newNetwork: now }) => ({ newNetwork: now && { ...now, tag: now.tag || String(next.value?.data?.tag ?? ''), push: found.length > 0 } }));
  };
  const change = (part) => set({ newNetwork: { ...newNetwork, ...part } });
  return (
    <FieldGroup title="Networks" about="Their VMs can only be on these.">
      {networks.length > 0 && <NetworkChoices networks={networks} chosen={(id) => networkIds.includes(id)} onToggle={(id, on) => set({ networkIds: on ? [...networkIds, id] : networkIds.filter((other) => other !== id) })} className="max-h-56 overflow-y-auto" />}
      {!networks.length && !mayCreate && <p className="text-xs text-gray-400">There are no networks you can hand out.</p>}
      {mayCreate && !newNetwork && <Button onClick={start}>New network for them</Button>}
      {newNetwork && (
        <Panel title="New network" actions={<Button size="small" onClick={() => set({ newNetwork: null })}>Leave out</Button>}>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <Field label="Name"><Input value={newNetwork.name} onChange={(event) => change({ name: event.target.value })} required maxLength={64} autoFocus /></Field>
              <Field label="Tag"><Input type="number" min="1" max="4094" value={newNetwork.tag} onChange={(event) => change({ tag: event.target.value })} readOnly={!isAdmin} placeholder="next free" /></Field>
            </div>
            {firewalls.length > 0 && <Checkbox checked={newNetwork.push} onChange={(event) => change({ push: event.target.checked })} label={`Set it up on ${firewalls.map((firewall) => firewall.name).join(' and ')}`} hint="Gives the network addresses and a way to the internet. Without it, VMs on it reach nothing." />}
          </div>
        </Panel>
      )}
    </FieldGroup>
  );
}
