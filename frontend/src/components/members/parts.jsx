// What adding a member, managing one and editing a role have in common.
import { useState } from 'react';
import { displayNode } from '../../utils/nodeRef.js';
import { PERM_GROUPS, namedPermissions } from '../../utils/permissionDefs.js';
import { QUOTA_FIELDS } from '../../utils/roleDiff.js';
import Field, { Checkbox, FieldGroup, Input } from '../Field.jsx';
import { Button, Rows } from '../sections.jsx';
import { Tag } from '../Status.jsx';

/**
 * Something to tick, as a row of a list: the whole row is the target. `mark` is what
 * saving is going to do with it, `extra` stands at the end.
 */
export function Choice({ mark, extra, ...props }) {
  return (
    <div className={`flex items-center gap-3 pr-4 ${props.disabled ? '' : 'hover:bg-gray-800'}`}>
      <Checkbox {...props} className="min-w-0 flex-1 py-3 pl-4" />
      {mark && <Tag tone="warning">{mark}</Tag>}
      {extra}
    </div>
  );
}

export const HighRisk = () => <Tag tone="warning">High risk</Tag>;

/** Every permission, in groups. `mark(key)` says what is going to change; `onAll(keys, on)` adds buttons for a whole group. */
export function Permissions({ has, onChange, onAll, mark }) {
  return PERM_GROUPS.map(({ label, perms }) => (
    <FieldGroup key={label} title={label} actions={onAll && <>
      <Button size="small" kind="quiet" disabled={perms.every((perm) => has(perm.key))} onClick={() => onAll(perms.map((perm) => perm.key), true)} aria-label={`Select all: ${label}`}>Select all</Button>
      <Button size="small" kind="quiet" disabled={!perms.some((perm) => has(perm.key))} onClick={() => onAll(perms.map((perm) => perm.key), false)} aria-label={`Clear: ${label}`}>Clear</Button>
    </>}>
      <Rows>
        {perms.map((perm) => (
          <Choice key={perm.key} checked={has(perm.key)} onChange={(event) => onChange(perm.key, event.target.checked)} mark={mark?.(perm.key)}
            label={perm.danger ? <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">{perm.label} <HighRisk /></span> : perm.label} hint={perm.desc} />
        ))}
      </Rows>
    </FieldGroup>
  ));
}

/** The names of some permissions, to read. */
export function PermissionNames({ keys }) {
  if (keys.length === 0) return <p className="text-[13px] text-gray-400">Nothing beyond their own VMs and networks.</p>;
  return (
    <ul className="grid gap-x-6 gap-y-2 text-sm text-gray-100 sm:grid-cols-2">
      {namedPermissions(keys).map((perm) => <li key={perm.key} className="flex flex-wrap items-center gap-2">{perm.label}{perm.danger && <HighRisk />}</li>)}
    </ul>
  );
}

/** What all VMs of somebody together may use. `role` is where an empty field takes its limit from, `usage` what is in use now. */
export function LimitFields({ values, onChange, role, usage, invalid = [], changed }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {QUOTA_FIELDS.map(({ key, column, used, field, unit }) => {
        const limit = values[key] === '' || values[key] === null || values[key] === undefined ? role?.[column] : Number(values[key]);
        const inUse = usage?.[used];
        const full = inUse !== undefined && limit !== null && limit !== undefined && inUse >= limit;
        const hint = [changed?.(key) && 'Changed.', inUse !== undefined && <span key="use" className={full ? 'text-yellow-400' : ''}>{inUse}{unit} in use{full ? ', nothing left' : ''}.</span>].filter(Boolean);
        return (
          <Field key={key} label={field} error={invalid.includes(key) && 'A whole number, or empty.'} hint={hint.length > 0 && hint.map((part, at) => <span key={at}>{at > 0 && ' '}{part}</span>)}>
            <Input type="number" min="0" step="1" value={values[key] ?? ''} onChange={(event) => onChange(key, event.target.value)} placeholder={role?.[column] != null ? `${role[column]}, from the role` : 'No limit'} />
          </Field>
        );
      })}
    </div>
  );
}

const SEARCH_FROM = 8;

/** The VMs to tick, as utils/memberForm.js puts them in order. One that belongs to somebody else has to be taken from them first. */
export function VmChoices({ vms, chosen, onToggle, mark, extra, className = '' }) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const shown = vms.filter((vm) => !wanted || [vm.name, vm.vmid, vm.owner].some((field) => String(field ?? '').toLowerCase().includes(wanted)));
  return <>
    {vms.length > SEARCH_FROM && <Field label="Search VMs"><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, number or owner" /></Field>}
    {shown.length > 0 ? (
      <Rows className={className}>
        {shown.map((vm) => (
          <Choice key={vm.key} disabled={!!vm.owner} checked={!vm.owner && chosen(vm.key)} onChange={(event) => onToggle(vm.key, event.target.checked)} mark={mark?.(vm.key)} extra={extra?.(vm)}
            label={vm.name} hint={[`VM ${vm.vmid} on ${displayNode(vm.node)}`, vm.owner ? `belongs to ${vm.owner}` : vm.promised || (vm.status === 'stopped' ? 'off' : vm.status)].filter(Boolean).join(', ')} />
        ))}
      </Rows>
    ) : vms.length > 0 && <p role="status" className="text-xs text-gray-400">No VM matches “{query.trim()}”.</p>}
  </>;
}

export function NetworkChoices({ networks, chosen, onToggle, mark, className = '' }) {
  return (
    <Rows className={className}>
      {networks.map((network) => (
        <Choice key={network.id} checked={chosen(network.id)} onChange={(event) => onToggle(network.id, event.target.checked)} mark={mark?.(network.id)} label={network.name}
          hint={<>tag {network.tag}{network.subnet?.network && <>, <span className="font-mono">{network.subnet.network}</span></>}{network.description && `, ${network.description}`}</>} />
      ))}
    </Rows>
  );
}

const WORDS = { grant: 'Adds', revoke: 'Takes away', field: 'Changes' };

/** What is about to be saved, one line each (utils/userDraft.js, utils/roleDiff.js). */
export function ChangeList({ changes }) {
  return (
    <ul aria-label="Changes" className="divide-y divide-gray-800 border border-gray-800">
      {changes.map((change) => (
        <li key={`${change.kind} ${change.label}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-[13px]">
          <span className="w-20 shrink-0 text-gray-400">{WORDS[change.kind]}</span>
          <span className="min-w-0 flex-1 basis-48 wrap-anywhere text-gray-100">
            {change.label}{change.kind === 'field' && <>: <span className="text-gray-400">{change.from}</span> → {change.to}</>}
          </span>
          {change.danger && <HighRisk />}
        </li>
      ))}
    </ul>
  );
}
