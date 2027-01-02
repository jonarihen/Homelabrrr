import { capital, decisionText, hourTime, modeLabel, quantity, reasonText } from '../../utils/energyView.js';
import { formatAge } from '../../utils/hardwareView.js';
import { Empty, Loading } from '../Callout.jsx';
import Fold from '../Fold.jsx';
import { Fact, Panel, Section } from '../sections.jsx';
import Status from '../Status.jsx';
import Table from '../Table.jsx';

const MONITORING = { enabled: ['ok', 'Measured'], degraded: ['warning', 'Last reading failed'], disabled: ['off', 'Not measured'] };

function Server({ host, preview, previewPending }) {
  const [tone, word] = host.stale ? ['warning', 'Stale'] : MONITORING[host.monitoring] || ['off', String(host.monitoring || 'Unknown')];
  const later = (text) => (previewPending ? '…' : text);
  return (
    <Panel title={host.name || host.alias} actions={<Status tone={tone}>{word}</Status>}>
      <dl>
        <Fact label="Power">{host.watts == null ? 'Unknown' : `${quantity(host.watts, 0)} W`}{host.ageSeconds != null && <span className="text-gray-400">, {formatAge(host.ageSeconds)} ago</span>}</Fact>
        <Fact label="Mode now">{host.observedMode ? modeLabel(host.observedMode) : 'Unknown'}</Fact>
        {host.reason ? <>
          <Fact label="Chosen">{decisionText({ mode: host.desiredMode, reason: host.reason, validUntil: host.manualUntil || host.priceValidUntil })}</Fact>
          <Fact label="Weekly schedule">{modeLabel(host.baseMode)}</Fact>
          <Fact label="Next change">{later(preview?.nextKnownChangeAt ? `${hourTime(preview.nextKnownChangeAt)}, to ${modeLabel(preview.nextKnownMode)}` : 'None known in the next 24 hours')}</Fact>
          {host.priceRulesEnabled && <Fact label="Price rules">{later(preview?.priceKnownUntil ? `Prices are published until ${hourTime(preview.priceKnownUntil)}; what follows is unknown` : 'Active where prices are published')}</Fact>}
        </> : <Fact label="Chosen">Not known</Fact>}
      </dl>
    </Panel>
  );
}

/** Which power mode each server is in, why, and what comes next. Nothing here can change a mode. */
export default function ServersSection({ hosts, pending, preview, previewPending }) {
  const plans = preview?.hosts || [];
  return (
    <Section title="Power modes" about="A lower mode saves power, a higher one is faster. The owner sets the rules; this page only shows them. A mode is a reading and may be a little old.">
      {pending ? <Loading label="Loading the servers…" /> : !hosts ? <Empty title="The servers are not available right now" /> : !hosts.length ? <Empty title="No server is measured yet">They appear here once the owner has connected one.</Empty>
        : <div className="grid gap-4 lg:grid-cols-2">{hosts.map((host) => <Server key={host.alias} host={host} preview={plans.find((item) => item.alias === host.alias)} previewPending={previewPending} />)}</div>}
      {plans.filter((plan) => plan.segments?.length).map((plan) => (
        <Fold key={plan.alias} title={`The next 24 hours on ${plan.name || plan.alias}`}>
          <div className="max-h-96 overflow-y-auto"><Table label={`The next 24 hours on ${plan.name || plan.alias}`} rows={plan.segments} rowKey="startAt" columns={[
            { key: 'from', title: 'From', render: (segment) => hourTime(segment.startAt) },
            { key: 'until', title: 'Until', render: (segment) => hourTime(segment.endAt) },
            { key: 'mode', title: 'Mode', render: (segment) => (segment.unknown ? <span className="text-yellow-400">Unknown, the price is not published</span> : modeLabel(segment.selectedMode)) },
            { key: 'why', title: 'Why', render: (segment) => (segment.unknown ? '' : capital(reasonText(segment.reason))) },
            { key: 'base', title: 'Weekly schedule', render: (segment) => modeLabel(segment.baseMode) },
            { key: 'price', title: 'kr./kWh', mono: true, align: 'right', render: (segment) => (segment.orePerKwh == null ? '' : quantity(segment.orePerKwh / 100, 3)) },
          ]} /></div>
        </Fold>
      ))}
    </Section>
  );
}
