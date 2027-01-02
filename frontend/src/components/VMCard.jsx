import { Link } from 'react-router-dom';
import { displayNode, routeNode } from '../utils/nodeRef.js';
import { sleepLabel } from '../utils/schedule.js';
import { sizeOf } from '../utils/size.js';
import { isNobodys } from '../utils/vmOwners.js';
import AttentionMark from './AttentionMark.jsx';
import { Checkbox } from './Field.jsx';
import LeaseBadge from './LeaseBadge.jsx';
import Meter from './Meter.jsx';
import { Tag } from './Status.jsx';
import StatusBadge from './StatusBadge.jsx';
import VmOwners from './VmOwners.jsx';

export const vmPath = (vm) => `/vm/${routeNode(vm)}/${vm.vmid}`;
export const vmName = (vm) => vm.name || `VM ${vm.vmid}`;
export const vmHost = (vm) => [vm.hostName, displayNode(vm.node)].filter(Boolean).join(' / ');
export const cpuPercent = (vm) => (vm.status === 'running' ? (vm.cpu || 0) * 100 : undefined);
export const memoryPercent = (vm) => (vm.status === 'running' && vm.maxmem ? (vm.mem || 0) / vm.maxmem * 100 : undefined);

/** What is special about a VM: its kind, lease, off hours and what needs attention. */
export function VmTags({ vm }) {
  return <>
    <AttentionMark problems={vm.problems} />
    {vm.type === 'lxc' && <Tag>LXC</Tag>}
    {!!vm.template && <Tag>Template</Tag>}
    <LeaseBadge lease={vm.lease} />
    {vm.schedule?.enabled && <Tag title="Off hours: the portal shuts it down and starts it again">{sleepLabel(vm.schedule)}{vm.schedule.skipActive && ', skipping next'}</Tag>}
  </>;
}

/** A VM for somebody with a few of them. Alone on the page it is as wide as the page. */
export default function VMCard({ vm, selected, onSelect }) {
  const path = vmPath(vm);
  const name = vmName(vm);
  const running = vm.status === 'running';
  return (
    <article className={`@container relative flex flex-col gap-3 border bg-gray-900 p-4 hover:border-gray-700 ${selected ? 'border-orange-600' : 'border-gray-800'}`}>
      <div className="flex items-start gap-3">
        <Checkbox checked={!!selected} onChange={() => onSelect(vm)} aria-label={`Select ${name}`} className="z-10 pointer-coarse:-my-3 pointer-coarse:-ml-3 pointer-coarse:pl-3" />
        <div className="min-w-0 flex-1">
          {/* The link covers the card, so that all of it can be pressed. */}
          <h3 className="text-[15px] font-semibold leading-5 text-gray-100 wrap-anywhere"><Link to={path} className="after:absolute after:inset-0">{name}</Link></h3>
          <p className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-gray-400">
            {vm.detectedIp && <span className="z-10 select-all font-mono text-gray-100">{vm.detectedIp}</span>}
            <span className="font-mono">{vm.vmid}</span>
            <span>{vmHost(vm)}</span>
          </p>
          {vm.owners?.length > 0 && <p className="mt-0.5 text-[13px] text-gray-400 [&_a]:relative [&_a]:z-10">Belongs to <VmOwners vm={vm} /></p>}
          {isNobodys(vm) && <p className="mt-0.5 text-[13px] text-gray-400">Nobody’s</p>}
        </div>
        <StatusBadge status={vm.status} />
      </div>
      <div className="flex flex-wrap gap-1.5 empty:hidden"><VmTags vm={vm} /></div>
      {running && (
        <div className="grid gap-x-8 gap-y-2.5 @xl:grid-cols-2">
          <Meter label="CPU" percent={cpuPercent(vm)} text={`${Math.round(cpuPercent(vm))}%${vm.maxcpu ? ` of ${vm.maxcpu} vCPU` : ''}`} />
          <Meter label="Memory" percent={memoryPercent(vm)} text={vm.maxmem ? sizeOf(vm.mem, vm.maxmem) : undefined} />
        </div>
      )}
    </article>
  );
}
