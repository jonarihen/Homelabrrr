import { useEffect, useId, useMemo, useState } from 'react';
import api from '../../api.js';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { emptyMember, generatePassword, limitsText, mayGive, memberRequest, memberVms, missingNetworks } from '../../utils/memberForm.js';
import { PERM_DEFS, VM_PERMISSIONS } from '../../utils/permissionDefs.js';
import ErrorCallout from '../ErrorCallout.jsx';
import Modal from '../Modal.jsx';
import { Button } from '../sections.jsx';
import MemberAdded from './MemberAdded.jsx';
import { Check, Group, TextField } from './parts.jsx';

const WAYS = [
  ['link', 'Send a link', 'They open it and choose their own password. It works once.'],
  ['password', 'Set a password', 'You pass on the user name and the password.'],
];
const DAYS = [['1', 'for a day'], ['7', 'for a week'], ['30', 'for a month'], ['', 'until it is used']];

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

  const submit = async (event) => {
    event.preventDefault();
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

  return (
    <Modal title="Add a member" onClose={close} size="lg">
      <form onSubmit={submit} className="space-y-6 p-5">
        <Group title="How do they get in?">
          <div className="grid gap-2 sm:grid-cols-2">
            {WAYS.map(([way, title, about]) => (
              <label key={way} className={`flex cursor-pointer items-start gap-3 border p-3 has-focus-visible:outline-2 has-focus-visible:outline-orange-600 ${form.way === way ? 'border-orange-600 bg-gray-800' : 'border-gray-700 hover:bg-gray-800'}`}>
                <input type="radio" name="way" value={way} checked={form.way === way} onChange={() => set({ way })} className="mt-0.5 shrink-0 accent-orange-600" />
                <span><span className="block text-sm text-gray-100">{title}</span><span className="mt-0.5 block text-xs text-gray-400">{about}</span></span>
              </label>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label={form.way === 'link' ? 'User name (optional)' : 'User name'} hint={form.way === 'link' ? 'A suggestion, they can choose another one.' : 'Letters, digits, dot, dash and underscore.'}
              value={form.username} onChange={(username) => set({ username })} required={form.way === 'password'} autoFocus minLength={3} maxLength={64} autoComplete="off" autoCapitalize="off" spellCheck="false" />
            {form.way === 'link' ? <ExpirySelect value={form.days} onChange={(days) => set({ days })} /> : (
              <TextField label="Password" hint="At least 12 characters. It is in the text you get at the end." value={form.password} onChange={(password) => set({ password })}
                required minLength={12} mono autoComplete="off" autoCapitalize="off" spellCheck="false"
                action={<Button className="shrink-0 whitespace-nowrap" onClick={() => set({ password: generatePassword() })}>New one</Button>} />
            )}
          </div>
        </Group>

        {may.role && <RoleGroup form={form} set={set} roles={roles} role={role} />}
        {may.things ? <>
          <NetworkGroup form={form} set={set} networks={networks} mayCreate={may.newNetwork} isAdmin={!!currentUser?.isAdmin} />
          <VmGroup vms={vms} chosen={form.vmKeys} onChange={(vmKeys) => set({ vmKeys })} />
          {missing.length > 0 && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 border border-yellow-600/40 bg-yellow-900/10 p-3 text-xs text-yellow-300">
              <p className="min-w-0 flex-1 basis-56">{missing.map((network) => `${network.vms.join(' and ')} ${network.vms.length === 1 ? 'is' : 'are'} on the network ${network.name}.`).join(' ')} Without it they cannot connect to the VM from the portal.</p>
              <Button onClick={() => set({ networkIds: [...form.networkIds, ...missing.map((network) => network.id)] })}>Give {missing.length === 1 ? 'the network' : 'the networks'} too</Button>
            </div>
          )}
        </> : (
          <p className="border border-gray-800 p-3 text-xs text-gray-300">A link from you gives a basic account. To hand over networks and VMs as well, choose “Set a password” or ask an administrator.</p>
        )}

        <Group title="Security">
          <Check checked={form.require2fa} onChange={(require2fa) => set({ require2fa })} title="Two-factor sign-in required" about="They set it up with an app on their phone before they can do anything else." />
        </Group>

        <ErrorCallout error={error} fallback="The member could not be added." />
        <div className="flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={saving}>{saving ? 'Adding…' : form.way === 'link' ? 'Create link' : 'Add member'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ExpirySelect({ value, onChange }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs text-gray-400">The link works</label>
      <select id={id} className="input" value={value} onChange={(event) => onChange(event.target.value)}>
        {DAYS.map(([days, label]) => <option key={days} value={days}>{label}</option>)}
      </select>
    </div>
  );
}

const LIMIT_FIELDS = [['maxCores', 'max_cores', 'Cores'], ['maxMemoryGb', 'max_memory_gb', 'Memory, GB'], ['maxStorageGb', 'max_storage_gb', 'Storage, GB']];

function RoleGroup({ form, set, roles, role }) {
  const id = useId();
  const limits = limitsText(role);
  return (
    <Group title="What may they do?">
      <Check checked={form.isAdmin} onChange={(isAdmin) => set({ isAdmin })} title="Administrator" about="May do everything, on every VM. Roles and limits do not apply." />
      {!form.isAdmin && <>
        <div>
          <label htmlFor={id} className="mb-1.5 block text-xs text-gray-400">Role</label>
          <select id={id} className="input" value={form.roleId} onChange={(event) => set({ roleId: event.target.value })}>
            <option value="">None, a basic account</option>
            {roles.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
          {role && <p className="mt-1.5 text-xs text-gray-400">{role.permissions.length} {role.permissions.length === 1 ? 'permission' : 'permissions'}. {limits ? `Limits: ${limits}.` : 'No limits.'}</p>}
        </div>
        {!role && (
          <details className="border border-gray-800">
            <summary className="cursor-pointer px-3 py-2 text-sm text-gray-200 pointer-coarse:py-3">Single permissions{Object.values(form.permissions).some(Boolean) ? `, ${Object.values(form.permissions).filter(Boolean).length} chosen` : ''}</summary>
            <div className="divide-y divide-gray-800 border-t border-gray-800">
              {[...VM_PERMISSIONS, ...PERM_DEFS].map((permission) => (
                <Check key={permission.key} plain checked={!!form.permissions[permission.key]} onChange={(on) => set({ permissions: { ...form.permissions, [permission.key]: on } })} title={permission.label} about={permission.desc} />
              ))}
            </div>
          </details>
        )}
        <details className="border border-gray-800">
          <summary className="cursor-pointer px-3 py-2 text-sm text-gray-200 pointer-coarse:py-3">{limits ? 'Other limits for this person' : 'Limits for this person'}</summary>
          <div className="grid grid-cols-3 gap-3 border-t border-gray-800 p-3">
            {LIMIT_FIELDS.map(([key, column, label]) => (
              <TextField key={key} label={label} type="number" min="0" step="1" placeholder={role?.[column] != null ? `${role[column]}` : 'No limit'}
                value={form.limits[key]} onChange={(value) => set({ limits: { ...form.limits, [key]: value } })} />
            ))}
          </div>
        </details>
      </>}
    </Group>
  );
}

function NetworkGroup({ form, set, networks, mayCreate, isAdmin }) {
  const { newNetwork, networkIds } = form;
  const [firewalls, setFirewalls] = useState([]);
  const toggle = (id, on) => set({ networkIds: on ? [...networkIds, id] : networkIds.filter((other) => other !== id) });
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
    <Group title="Networks" about="Their VMs can only be on these.">
      {networks.length > 0 && (
        <div className="max-h-56 divide-y divide-gray-800 overflow-y-auto border border-gray-800">
          {networks.map((network) => (
            <Check key={network.id} plain checked={networkIds.includes(network.id)} onChange={(on) => toggle(network.id, on)} title={network.name}
              about={<>tag {network.tag}{network.subnet?.network && <>, <span className="font-mono">{network.subnet.network}</span></>}</>} />
          ))}
        </div>
      )}
      {!networks.length && !mayCreate && <p className="text-xs text-gray-400">There are no networks you can hand out.</p>}
      {mayCreate && !newNetwork && <Button onClick={start}>New network for them</Button>}
      {newNetwork && (
        <div className="space-y-3 border border-gray-700 p-3">
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-sm text-gray-100">New network</h4>
            <Button onClick={() => set({ newNetwork: null })}>Leave out</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <TextField label="Name" value={newNetwork.name} onChange={(name) => change({ name })} required maxLength={64} autoFocus />
            <TextField label="Tag" type="number" min="1" max="4094" value={newNetwork.tag} onChange={(tag) => change({ tag })} readOnly={!isAdmin} placeholder="next free" />
          </div>
          {firewalls.length > 0 && <Check checked={newNetwork.push} onChange={(push) => change({ push })} title={`Set it up on ${firewalls.map((firewall) => firewall.name).join(' and ')}`} about="Gives the network addresses and a way to the internet. Without it, VMs on it reach nothing." />}
        </div>
      )}
    </Group>
  );
}

const SEARCH_FROM = 8;

function VmGroup({ vms, chosen, onChange }) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const shown = vms.filter((vm) => !wanted || [vm.name, vm.vmid, vm.owner].some((field) => String(field).toLowerCase().includes(wanted)));
  const free = vms.filter((vm) => !vm.owner).length;
  return (
    <Group title="VMs" about={free ? 'A VM belongs to one member. Free ones come first.' : 'Every VM belongs to somebody already.'}>
      {vms.length > SEARCH_FROM && <TextField label="Search VMs" type="search" value={query} onChange={setQuery} placeholder="Name, number or owner" />}
      {shown.length > 0 && (
        <div className="max-h-64 divide-y divide-gray-800 overflow-y-auto border border-gray-800">
          {shown.map((vm) => (
            <Check key={vm.key} plain disabled={!!vm.owner} checked={!vm.owner && chosen.includes(vm.key)} onChange={(on) => onChange(on ? [...chosen, vm.key] : chosen.filter((key) => key !== vm.key))}
              title={vm.name} about={[`VM ${vm.vmid}`, vm.owner ? `belongs to ${vm.owner}` : vm.promised || vm.status].join(', ')} />
          ))}
        </div>
      )}
    </Group>
  );
}
