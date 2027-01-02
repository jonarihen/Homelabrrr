import { useMemo } from 'react';
import { Empty } from '../../../components/Callout.jsx';
import Status from '../../../components/Status.jsx';
import Table from '../../../components/Table.jsx';
import { Button } from '../../../components/sections.jsx';
import { describeServices } from './services.js';

const from = (p) => p.srcVlan?.name || p.srcintf;
const to = (p) => (p.isInternet ? 'the internet' : p.dstVlan?.name || p.dstintf);
const services = (p) => describeServices(p.service).replace(/^all /, 'All '); // names stay as they are

const COLUMNS = [
  { key: 'rule', title: 'Rule', sort: (p) => `${from(p)} ${to(p)}`, render: (p) => <>{from(p)} <span className="font-normal text-gray-400">to</span> {to(p)}</> },
  { key: 'state', title: 'State', sort: (p) => p.action, render: (p) => (p.action === 'accept' ? <Status tone="ok">Allowed</Status> : <Status tone="danger">Blocked</Status>) },
  { key: 'service', title: 'What', render: services },
  { key: 'group', title: 'Group on the firewall', hideOnPhone: true, sort: (p) => p.globalLabel || p.srcintf, render: (p) => p.globalLabel || <span className="font-mono">{p.srcintf}</span> },
];

// Every rule of the firewall, those of one group together and otherwise in its own order.
export default function PolicyRulesTab({ policies, onDelete }) {
  const rows = useMemo(() => [...Map.groupBy(policies, (p) => p.globalLabel || p.srcintf).values()].flat(), [policies]);
  return (
    <Table
      label="All network rules" columns={COLUMNS} rows={rows} rowKey="policyid"
      actions={(p) => !p.isInternet && <Button size="small" kind="danger" onClick={() => onDelete(p.policyid)} aria-label={`Delete the rule from ${from(p)} to ${to(p)}`}>Delete</Button>}
      empty={<Empty title="No rules yet">No network can reach another one. Choose two networks under Map to allow something.</Empty>}
    >
      {policies.some((p) => p.isInternet) && 'The way to the internet comes with a network and goes with it, so it cannot be deleted here.'}
    </Table>
  );
}
