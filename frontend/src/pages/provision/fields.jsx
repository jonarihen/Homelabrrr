// The parts that the three ways to a new VM have in common. Each section takes
// `form` and `put(patch)`, which merges into it.
import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Radio, Select, Textarea } from '../../components/Field.jsx';
import Meter from '../../components/Meter.jsx';
import { Button, Panel, Section } from '../../components/sections.jsx';
import KeyChoice from '../../components/ssh/KeyChoice.jsx';
import { cloudInitLoginMissing, NO_LOGIN_MESSAGE } from '../../utils/cloudInitCredentials.js';
import { day } from '../../utils/dates.js';
import { displayNode } from '../../utils/nodeRef.js';
import { costOf } from '../../utils/provisionCost.js';
import { toPveVmName } from '../../utils/vmName.js';

export const hostLabel = (host) => `${host.hostName ? `${host.hostName} / ` : ''}${displayNode(host.node)}`;

/** A list from the API for the form: null while it loads, `failed` when it did not. */
export function useList(url) {
  const [state, setState] = useState({ list: null, failed: null });
  const load = useCallback(() => {
    setState({ list: null, failed: null });
    api.get(url).then((r) => setState({ list: r.data, failed: null })).catch((failed) => setState({ list: null, failed }));
  }, [url]);
  useEffect(() => { load(); }, [load]);
  return { ...state, load };
}

/** What the VM is made from. `ways` is the choice between an image, a template and nothing. */
export function StartFrom({ about, ways, source, choices, chosen, onChoose, failed, children }) {
  return (
    <Section title="Start from" about={about} actions={ways}>
      {children || (source.failed ? <ErrorCalloutRetry error={source.failed} fallback={failed} onRetry={source.load} /> : !source.list ? <Loading rows={2} /> : (
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="sr-only">Start from</legend>
          {choices.map(({ item, name, facts }) => (
            <Radio key={item.id} name="start-from" label={name} hint={<span className="wrap-anywhere">{facts}</span>} checked={chosen?.id === item.id} onChange={() => onChoose(item)} className="border border-gray-800 bg-gray-900 px-4 py-3 hover:border-gray-700 has-checked:border-orange-600" />
          ))}
        </fieldset>
      ))}
    </Section>
  );
}
const ErrorCalloutRetry = ({ onRetry, ...props }) => <div className="space-y-3"><ErrorCallout {...props} /><Button onClick={onRetry}>Try again</Button></div>;

// Proxmox only takes lowercase letters, digits and hyphens. Saying what the name
// becomes keeps "My Web" turning into my-web from being a surprise.
function nameHint(typed) {
  const safe = toPveVmName(typed);
  if (!typed.trim()) return { hint: 'Lowercase letters, digits and hyphens.' };
  if (!safe) return { error: 'The name needs letters or digits.' };
  return safe === typed ? {} : { hint: <>It becomes <span className="font-mono text-gray-100">{safe}</span>.</> };
}

export function NameAndSize({ about, form, put, maxCores = 64, minDisk = 1 }) {
  const number = (key) => ({ type: 'number', inputMode: 'decimal', mono: true, required: true, value: form[key], onChange: (e) => put({ [key]: e.target.value }) });
  return (
    <Section title="Name and size" about={about}>
      <Panel className="space-y-4">
        <Field label="Name" {...nameHint(form.name)}><Input required value={form.name} onChange={(e) => put({ name: e.target.value })} placeholder="web-01" autoComplete="off" autoCapitalize="none" spellCheck={false} /></Field>
        <div className="grid grid-cols-3 gap-4">
          <Field label="CPU cores"><Input {...number('cores')} min="1" max={maxCores} /></Field>
          <Field label="Memory in GB"><Input {...number('memory')} min="0.5" step="0.5" /></Field>
          <Field label="Disk in GB"><Input {...number('disk')} min={minDisk} /></Field>
        </div>
      </Panel>
    </Section>
  );
}

/**
 * Where it is on the network. Members have to take one of theirs, and with only one
 * it is filled in. Administrators may leave it out, and choose the bridge.
 */
export function Network({ form, put, vlans, isAdmin, bridges, children }) {
  const only = !isAdmin && vlans?.length === 1 ? String(vlans[0].tag) : '';
  useEffect(() => { if (only && !form.vlanTag) put({ vlanTag: only }); }, [only, form.vlanTag, put]);
  const choice = vlans?.length > 0;
  if (!choice && !isAdmin && !children) return null;
  return (
    <Section title="Network">
      <Panel className="grid gap-4 sm:grid-cols-2">
        {choice && (
          <Field label="Network">
            <Select value={form.vlanTag} onChange={(e) => put({ vlanTag: e.target.value })} required={!isAdmin}>
              {isAdmin ? <option value="">None (untagged)</option> : <option value="" disabled>Choose a network</option>}
              {vlans.map((vlan) => <option key={vlan.id} value={vlan.tag}>{vlan.name} (VLAN {vlan.tag})</option>)}
            </Select>
          </Field>
        )}
        {/* Everybody else is pinned to vmbr0 by the backend, so that a bridge cannot smuggle in a VLAN. */}
        {isAdmin && bridges && (
          <Field label="Bridge">
            <Select value={form.bridge} onChange={(e) => put({ bridge: e.target.value })}>
              {bridges.map((b) => <option key={b.iface} value={b.iface}>{b.iface}{b.comments ? ` (${b.comments})` : ''}</option>)}
              {bridges.length === 0 && <option value="vmbr0">vmbr0</option>}
            </Select>
          </Field>
        )}
        {children}
      </Panel>
    </Section>
  );
}

export const NO_CLOUD_INIT = { user: '', password: '', keyIds: [], ipMode: 'dhcp', ipAddress: '', ipGateway: '', allowNoLogin: false };
/** Cloud-init as the API wants it. */
export const cloudInitBody = (ci, defaultUser) => ({
  ciUser: ci.user || defaultUser || undefined, // named, so the console suggests it later
  ciPassword: ci.password || undefined,
  sshKeyIds: ci.keyIds.length > 0 ? ci.keyIds : undefined,
  allowNoLogin: ci.allowNoLogin || undefined,
  ipMode: ci.ipMode,
  ipAddress: ci.ipMode === 'static' ? ci.ipAddress : undefined,
  ipGateway: ci.ipMode === 'static' ? (ci.ipGateway || undefined) : undefined,
});
export const noLogin = (ci, keys) => cloudInitLoginMissing({ password: ci.password, keyIds: ci.keyIds, keys });

/** DHCP, or an address of its own. Goes into the section Network. */
export function IpAddress({ ci, setCi }) {
  const set = (key) => (e) => setCi((old) => ({ ...old, [key]: e.target.value }));
  return <>
    <Field label="IP address">
      <Select value={ci.ipMode} onChange={set('ipMode')}>
        <option value="dhcp">Automatic (DHCP)</option>
        <option value="static">Fixed</option>
      </Select>
    </Field>
    {ci.ipMode === 'static' && <>
      <Field label="Address and prefix"><Input mono value={ci.ipAddress} onChange={set('ipAddress')} placeholder="10.0.20.50/24" required /></Field>
      <Field label="Gateway" optional><Input mono value={ci.ipGateway} onChange={set('ipGateway')} placeholder="10.0.20.1" /></Field>
    </>}
  </>;
}

/**
 * Who can sign in. A cloud image has no password of its own and a locked user, so
 * without either credential nobody could; the API enforces the same.
 */
export function SignIn({ ci, setCi, keys, onKeys, forOther, defaultUser }) {
  const set = (key) => (e) => setCi((old) => ({ ...old, [key]: e.target.value }));
  const chooseKeys = useCallback((keyIds) => setCi((old) => ({ ...old, keyIds })), [setCi]);
  return (
    <Section title="Signing in" about="Set up when the VM starts for the first time.">
      <Panel className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {/* Unknown default user: ask for one rather than leave the login name a guess. */}
          <Field label="Username" optional={!!defaultUser} hint={defaultUser ? <>Leave it empty to sign in as <span className="font-mono text-gray-100">{defaultUser}</span>.</> : 'This system has no known user, so choose a name.'}>
            <Input value={ci.user} onChange={set('user')} placeholder={defaultUser} required={!defaultUser} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </Field>
          <Field label="Password" optional hint="At least 12 characters."><Input type="password" minLength={12} value={ci.password} onChange={set('password')} autoComplete="new-password" /></Field>
        </div>
        <KeyChoice keys={keys} onKeys={onKeys} chosen={ci.keyIds} onChoose={chooseKeys} forOther={forOther} />
        {noLogin(ci, keys) && (
          <Callout tone="warning" title={NO_LOGIN_MESSAGE}>
            <Checkbox className="mt-1" label="I know that nobody can sign in to this VM" checked={ci.allowNoLogin} onChange={(e) => setCi((old) => ({ ...old, allowNoLogin: e.target.checked }))} />
          </Callout>
        )}
      </Panel>
    </Section>
  );
}

export function Owner({ form, put, users }) {
  return (
    <Field label="Belongs to" hint="Administrators see every VM anyway.">
      <Select value={form.assignTo} onChange={(e) => put({ assignTo: e.target.value })}>
        <option value="">Nobody yet</option>
        {users.map((user) => <option key={user.id} value={user.id}>{user.username}{user.is_admin ? ' (administrator)' : ''}</option>)}
      </Select>
    </Field>
  );
}

/** What is left: a note, and what happens when nobody renews the lease. */
export function LastThings({ form, put, lease, children }) {
  return (
    <Section title="Last things">
      <Panel className="space-y-4">
        <Field label="Description" optional><Textarea rows={2} value={form.description} onChange={(e) => put({ description: e.target.value })} placeholder="What is it for?" /></Field>
        {children}
        <LeaseNote lease={lease} />
      </Panel>
    </Section>
  );
}

// Every new VM gets the same lease (backend: utils/leases.ts); 0 days means that it has no end.
function LeaseNote({ lease }) {
  if (!lease?.defaultDays) return null;
  const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
  return (
    <div className="border-t border-gray-800 pt-4 text-xs text-gray-400">
      <p className="text-sm text-gray-100">Lease: {days(lease.defaultDays)}, until {day(Date.now() + lease.defaultDays * 86_400_000)}</p>
      <p className="mt-1 max-w-2xl">
        Renewing it on the page of the VM starts the {days(lease.defaultDays)} again, as often as you like. When the lease ends, the VM is shut down, not deleted: renew it, and you can start it again.
        {' '}{lease.graceDays ? `Another ${days(lease.graceDays)} later, an administrator may remove it.` : 'An administrator may then remove it.'}
      </p>
    </div>
  );
}

/** What every form here is in. Fields that are scrolled to stop above the bar at the end. */
export const formLook = 'space-y-6 [&_:is(input,select,textarea)]:scroll-mb-32';

/**
 * The end of the form, always in view: what the VM takes of the person's limits, and
 * the button. `missing` says what has to be chosen first.
 */
export function Finish({ quota, form, error, missing, busy }) {
  const cost = costOf(quota, { cores: form?.cores, memoryGb: form?.memory, diskGb: form?.disk });
  return <>
    <ErrorCallout error={error} />
    <div className="sticky bottom-0 z-10 -mx-4 border-y border-gray-800 bg-gray-950 px-4 py-3 sm:mx-0 sm:border sm:bg-gray-900 [@media(max-height:30rem)]:static">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          {cost.limits.length > 0 ? (
            <div role="group" aria-label="Your limits with this VM" className="grid grid-cols-3 gap-4">
              {cost.limits.map((limit) => (
                // Red only beyond the limit: using all of it is fine.
                <Meter key={limit.key} label={limit.label} percent={limit.percent} text={limit.text} warn={90} danger={100.01} className="max-sm:[&>div:first-child]:flex-col max-sm:[&>div:first-child]:gap-0" />
              ))}
            </div>
          ) : <p className="text-sm text-gray-400">{form ? <>It gets <span className="text-gray-100">{cost.text}</span>.</> : ''}</p>}
        </div>
        <Button type="submit" kind="primary" busy={busy} disabled={!!missing} className="max-sm:w-full">Create VM</Button>
      </div>
      {(cost.over || missing) && (
        <p role="status" className={`mt-2 text-xs ${cost.over ? 'text-red-400' : 'text-gray-400'}`}>
          {cost.over ? 'This goes over your limit. Make the VM smaller, or ask for a higher limit.' : missing}
        </p>
      )}
    </div>
  </>;
}
