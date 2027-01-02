import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../api.js';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard.js';
import { memberVms } from '../../utils/memberForm.js';
import { routeNode, vmIdentityKey } from '../../utils/nodeRef.js';
import { MAX_BATCH_ITEMS, buildUserPatch, describeUserChanges, draftFromState, invalidQuotaKeys, oversizedAssignmentSections } from '../../utils/userDraft.js';
import Callout, { Empty, Loading } from '../Callout.jsx';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Checkbox, FieldGroup, Input, Select } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button, TextLink } from '../sections.jsx';
import Tabs from '../Tabs.jsx';
import MemberAccount from './MemberAccount.jsx';
import { ChangeList, LimitFields, NetworkChoices, PermissionNames, Permissions, VmChoices } from './parts.jsx';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Everything about one member. What they may do and what they have is a draft until
 * it is reviewed and saved in one request with the version it was made from, so that
 * only that changes. The tab Account acts at once.
 */
export default function ManageMember({ currentUser, user, vms: allVMs, networks: allVLANs, roles, invites, usage, onClose }) {
  const confirm = useConfirm();
  const toast = useToast();
  // Roles, permissions and limits are for administrators to give.
  const mayGive = !!currentUser?.isAdmin;
  const [tab, setTab] = useState(mayGive ? 'access' : 'vms');
  const [accountOpened, setAccountOpened] = useState(false); // stays from then on, with what was typed
  const [state, setState] = useState(null);
  const [draft, setDraft] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/admin/users/${user.id}/state`);
      setState(data);
      setDraft(draftFromState(data));
    } catch (err) {
      setError(err);
    }
  }, [user.id]);
  useEffect(() => { load(); }, [load]);

  // Theirs first, and they stay in place while they are unticked.
  const vms = useMemo(() => {
    if (!state) return [];
    const theirs = state.vms.map((given) => {
      const known = allVMs.find((vm) => vmIdentityKey(vm) === vmIdentityKey(given));
      return { key: vmIdentityKey(given), node: routeNode(given), vmid: given.vmid, name: known?.name || `VM ${given.vmid}`, status: known?.status };
    });
    const keys = new Set(theirs.map((vm) => vm.key));
    return [...theirs, ...memberVms(allVMs, invites).filter((vm) => !keys.has(vm.key))];
  }, [state, allVMs, invites]);

  const name = state?.username || user.username;
  const definitions = state?.roleDefinitions || roles;
  const changes = state && draft ? describeUserChanges(state, draft, { allVMs, allVLANs, roles: definitions }) : [];
  const pending = changes.length;
  const badLimits = draft ? invalidQuotaKeys(draft.quotas) : [];
  const tooMany = state && draft && oversizedAssignmentSections(buildUserPatch(state, draft, { allVMs })).length > 0;
  const blocked = badLimits.length > 0 ? 'A limit is not a whole number.' : tooMany ? `At most ${MAX_BATCH_ITEMS} VMs or networks at a time.` : '';

  const discardQuestion = { title: `Discard the changes to ${name}?`, message: `${count(pending, 'change is', 'changes are')} not saved yet.`, confirmLabel: 'Discard', danger: true };
  useUnsavedChangesGuard(pending > 0, discardQuestion);
  const close = async () => { if (!pending || await confirm(discardQuestion)) onClose(); };

  if (!state || !draft) {
    return (
      <Modal title={`Manage ${name}`} onClose={onClose} size="lg" actions={<Button onClick={onClose}>Done</Button>}>
        {error ? <ErrorCallout error={error} fallback="The account could not be loaded." /> : <Loading label={`Loading ${name}…`} rows={4} />}
      </Modal>
    );
  }

  const baseVms = new Set(state.vms.map(vmIdentityKey));
  const baseNetworks = new Set(state.vlan_ids);
  // What saving would do to one entry of a list.
  const markIn = (base, now) => (key) => (base.has(key) === now.has(key) ? '' : now.has(key) ? 'Added' : 'Taken away');
  const toggleIn = (part) => (key, on) => setDraft((current) => {
    const next = new Set(current[part]);
    if (on) next.add(key); else next.delete(key);
    return { ...current, [part]: next };
  });
  const everyVm = draft.permissions.can_operate_all_vms ? 'operate' : draft.permissions.see_all_vms ? 'see' : '';
  const mayOpenVms = !!(currentUser?.isAdmin || currentUser?.permissions?.seeAllVms || currentUser?.permissions?.canOperateAllVms);

  return (
    <Modal
      title={`Manage ${name}`} onClose={reviewing ? () => setReviewing(false) : close} size="lg"
      tabs={<Tabs label={`Parts of ${name}`} value={tab} onChange={(next) => { setTab(next); setError(null); if (next === 'account') setAccountOpened(true); }} items={[
        ...(mayGive ? [{ id: 'access', label: 'Access' }, { id: 'limits', label: 'Limits' }] : []),
        { id: 'vms', label: 'VMs', count: draft.vmKeys.size },
        { id: 'networks', label: 'Networks', count: draft.vlanIds.size },
        { id: 'account', label: 'Account' },
      ]} />}
      actions={pending > 0 ? <>
        <p role="status" className={`mr-auto min-w-0 flex-1 basis-40 self-center text-xs text-gray-400 ${blocked ? 'max-sm:basis-full' : 'max-sm:sr-only'}`}>
          <span className="text-yellow-400">{count(pending, 'change')} not saved.</span>
{blocked && ` ${blocked}`}
        </p>
        <Button onClick={() => { setDraft(draftFromState(state)); setError(null); }}>Discard</Button>
        <Button kind="primary" onClick={() => setReviewing(true)} disabled={!!blocked}>Review {count(pending, 'change')}</Button>
      </> : <Button onClick={close}>Done</Button>}
    >
      <ErrorCallout error={error} />
      <div role="tabpanel" aria-label={{ access: 'Access', limits: 'Limits', vms: 'VMs', networks: 'Networks', account: 'Account' }[tab]} className="space-y-6">
        {(tab === 'access' || tab === 'limits') && user.is_admin && <Callout title={`${name} is an administrator`}>They may do everything, on every VM. Roles, permissions and limits do not apply.</Callout>}
        {tab === 'access' && !user.is_admin && <Access state={state} draft={draft} setDraft={setDraft} roles={definitions} user={user} />}
        {tab === 'limits' && !user.is_admin && (
          <FieldGroup title="All their VMs together" about="Checked when they create a VM or give one more. Empty is no limit, or that of their role.">
            <LimitFields values={draft.quotas} onChange={(key, value) => setDraft((current) => ({ ...current, quotas: { ...current.quotas, [key]: value } }))} usage={usage} invalid={badLimits}
              role={definitions.find((role) => String(role.id) === draft.roleId)} changed={(key) => String(draft.quotas[key]) !== String(draftFromState(state).quotas[key])} />
          </FieldGroup>
        )}
        {tab === 'vms' && <>
          {everyVm && (
            <Callout title={everyVm === 'operate' ? 'They may operate every VM' : 'They may see every VM'}>
              That comes from their permissions. Only a VM that is theirs can also be deleted, restored or rolled back by them.
            </Callout>
          )}
          <FieldGroup title="Which VMs are theirs?" about="A VM belongs to one member.">
            {vms.length > 0 ? (
              <VmChoices vms={vms} chosen={(key) => draft.vmKeys.has(key)} onToggle={toggleIn('vmKeys')} mark={markIn(baseVms, draft.vmKeys)}
                extra={(vm) => mayOpenVms && baseVms.has(vm.key) && <TextLink to={`/vm/${vm.node}/${vm.vmid}`} aria-label={`Open ${vm.name}`} className="text-[13px]">Open</TextLink>} />
            ) : <Empty title="No VMs yet" />}
          </FieldGroup>
        </>}
        {tab === 'networks' && (
          <FieldGroup title="Which networks may their VMs be on?" about="Taking a network away also ends their open consoles.">
            {allVLANs.length > 0
              ? <NetworkChoices networks={allVLANs} chosen={(id) => draft.vlanIds.has(id)} onToggle={toggleIn('vlanIds')} mark={markIn(baseNetworks, draft.vlanIds)} />
              : <Empty title="No networks to hand out">There are none yet, or you may not see them.</Empty>}
          </FieldGroup>
        )}
        {accountOpened && <div hidden={tab !== 'account'} className="space-y-6"><MemberAccount user={user} name={name} pending={pending} isAdmin={mayGive} onRenamed={load} /></div>}
      </div>

      {reviewing && (
        <Review
          user={{ id: user.id, username: state.username }} state={state} draft={draft} changes={changes} allVMs={allVMs}
          onBack={() => setReviewing(false)}
          onSaved={(data) => { setState(data); setDraft(draftFromState(data)); setReviewing(false); toast.success(`Saved ${count(pending, 'change')} to ${state.username}.`); }}
          onStale={async (message) => { setReviewing(false); setError(message); await load(); }}
        />
      )}
    </Modal>
  );
}

function Access({ state, draft, setDraft, roles, user }) {
  const role = roles.find((entry) => String(entry.id) === draft.roleId);
  const was = (key) => !!state.permissions[key];
  const has = (key) => !!draft.permissions[key];
  const own = Object.keys(draft.permissions).filter(has).length;
  return <>
    <Field label="Role" hint={role ? 'The role decides what they may do. Change the role itself under Roles, for everybody who has it.' : 'Without a role, what they may do is set here for them alone.'}>
      <Select value={draft.roleId} onChange={(event) => setDraft((current) => ({ ...current, roleId: event.target.value }))}>
        <option value="">No role</option>
        {roles.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({count(entry.permissions.length, 'permission')})</option>)}
      </Select>
    </Field>
    {role ? (
      <FieldGroup title={`What ${role.name} allows`} about={own > 0 && `They also have ${count(own, 'permission')} of their own. ${own === 1 ? 'It counts' : 'They count'} again when the role is taken away.`}>
        <PermissionNames keys={role.permissions} />
      </FieldGroup>
    ) : (
      <Permissions has={has} onChange={(key, on) => setDraft((current) => ({ ...current, permissions: { ...current.permissions, [key]: on } }))} mark={(key) => (was(key) === has(key) ? '' : has(key) ? 'Added' : 'Taken away')} />
    )}
    <FieldGroup title="Security">
      <Checkbox checked={draft.require2fa} onChange={(event) => setDraft((current) => ({ ...current, require2fa: event.target.checked }))} label="Two-factor sign-in required"
        hint={user.twoFactorEnabled ? 'They have set it up.' : 'They have not set it up. Once it is required, they can do nothing else before they have.'} />
    </FieldGroup>
  </>;
}

/** The last look: exactly what saving changes, and nothing else is sent. */
function Review({ user, state, draft, changes, allVMs, onBack, onSaved, onStale }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [typed, setTyped] = useState('');
  const dangerous = changes.some((change) => change.danger);

  const save = async () => {
    const body = buildUserPatch(state, draft, { allVMs });
    if (!body) { onBack(); return; }
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.patch(`/admin/users/${user.id}`, body);
      onSaved(data);
    } catch (err) {
      if (err.response?.status === 409) {
        onStale(`${err.response.data?.error || 'This account was changed meanwhile.'} Your changes were discarded.`);
        return;
      }
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Review changes to ${user.username}`} onClose={onBack} onSubmit={save} actions={<>
      <Button onClick={onBack}>Back</Button>
      <Button type="submit" kind="primary" busy={busy} disabled={dangerous && typed.trim() !== user.username}>Save {count(changes.length, 'change')}</Button>
    </>}>
      <ChangeList changes={changes} />
      <p className="text-xs text-gray-400">Saved together: if one part fails, nothing changes.</p>
      {dangerous && (
        <Callout tone="warning" title="This is a change with a high risk">
          <Field label={`Type ${user.username} to confirm`} className="mt-3">
            <Input value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus autoComplete="off" autoCapitalize="none" spellCheck="false" />
          </Field>
        </Callout>
      )}
      <ErrorCallout error={error} fallback="The changes could not be saved." />
    </Modal>
  );
}
