import { useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Loading } from '../../components/Callout.jsx';
import TimeSeriesChart from '../../components/energy/TimeSeriesChart.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Fold from '../../components/Fold.jsx';
import { Button, Fact, Panel } from '../../components/sections.jsx';
import Stat from '../../components/Stat.jsx';
import Status from '../../components/Status.jsx';
import { markerPositions, modeLabel, quantity } from '../../utils/energyView.js';
import { formatFan, formatTemperature, healthAvailability } from '../../utils/hardwareHealth.js';
import { formatAge, formatWatts, powerPoints, sensorTroubles, telemetryState } from '../../utils/hardwareView.js';

const TONES = { online: 'ok', degraded: 'warning', stale: 'warning', offline: 'danger' };

// Energy of a period, and how much of the time was measured: missing readings are never counted as zero.
function Energy({ label, kwh, covered, expected }) {
  return <Stat label={label} value={kwh == null ? 'Unknown' : `${quantity(Number(kwh), 2)} kWh`} hint={kwh == null ? 'Nothing measured' : `${Math.round(100 * Number(covered || 0) / Math.max(1, Number(expected || 1)))}% of the time measured`} />;
}

function Sensors({ title, availability, items, format, children }) {
  return (
    <div>
      <h4 className="text-[13px] font-medium text-gray-100">{title}</h4>
      <p className="mb-1 text-xs text-gray-400">{availability}</p>
      <dl>
        {(items || []).map((item, index) => <Fact key={`${item.name}-${index}`} label={item.name}>{format(item)}</Fact>)}
        {children}
      </dl>
    </div>
  );
}
const withHealth = (text, item) => (item.health ? `${text}, ${item.health}` : text);

/** What the iLO of a server measures: watts, its power mode and its sensors over the last day. */
export default function HardwareTelemetryView({ connection, onConnectionChange }) {
  const [telemetry, setTelemetry] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!connection) return;
    let live = true;
    const load = () => api.get(`/admin/hardware-connections/${connection.id}/telemetry?hours=24`)
      .then(({ data }) => { if (live) { setTelemetry(data); setError(''); } })
      .catch(() => { if (live) setError('The readings could not be loaded. They are asked for again every minute.'); });
    load();
    const timer = setInterval(load, 60_000);
    return () => { live = false; clearInterval(timer); };
  }, [connection]);
  async function toggle() {
    setBusy(true); setError('');
    try {
      const { data } = await api.put(`/admin/hardware-connections/${connection.id}/collection`, { enabled: !connection.collection_enabled, configVersion: connection.config_version });
      onConnectionChange(data);
    } catch (err) { setError(err.response?.data?.error || 'Collecting could not be switched. Try again.'); }
    finally { setBusy(false); }
  }

  const capabilities = connection.capabilities || {};
  const collecting = connection.collection_enabled;
  const measures = capabilities.monitoring === 'supported';
  const blocked = collecting ? '' : !connection.system_uuid || connection.last_status !== 'online' ? 'Test the iLO before you turn this on.' : !measures ? 'This iLO does not report the watts it draws.' : '';
  const panel = telemetryState(connection, telemetry);
  const { latest, stats, summary, range } = telemetry || {};
  const health = latest?.health;
  const troubles = latest && !latest.stale ? sensorTroubles(health) : [];
  const changes = markerPositions((telemetry?.modeChanges || []).map((change) => ({ ...change, previousMode: change.previous_mode })), range?.start, range?.end);
  const change = (marker) => `${modeLabel(marker.previousMode)} to ${modeLabel(marker.mode)}`;
  const redundancy = health?.powerRedundancy?.health || health?.powerRedundancy?.state || (capabilities.powerRedundancy === 'unsupported' ? 'Not supported' : 'Not available');
  return <section className="space-y-3" aria-label="Measurements">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="text-sm font-medium text-gray-100">Measurements</h3>
        {(telemetry || !error) && <p data-state={panel.state}><Status tone={TONES[panel.state]}>{panel.text}</Status></p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {blocked && <span className="text-xs text-gray-400">{blocked}</span>}
        <Button size="small" busy={busy} disabled={!!blocked} onClick={toggle}>{collecting ? 'Stop collecting' : 'Start collecting'}</Button>
      </div>
    </div>
    <ErrorCallout error={error} />
    {troubles.length > 0 && <Callout tone="warning" title="A sensor reports a problem">{troubles.join(', ')}</Callout>}
    {!telemetry && !error && <Loading label="Loading the readings…" />}
    {telemetry && <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Power now" value={latest ? formatWatts(latest.watts) : 'Unknown'} hint={latest ? `${latest.stale ? 'Stale, ' : ''}${formatAge(latest.ageSeconds)} ago` : 'No reading, which is not zero'} />
        <Stat label="Mode now" value={latest?.mode ? modeLabel(latest.mode) : 'Unknown'} hint="Read from the iLO" />
        <Energy label="Energy today" kwh={summary?.today_kwh} covered={summary?.today_covered_seconds} expected={summary?.today_expected_seconds} />
        <Energy label="Energy this month" kwh={summary?.month_kwh} covered={summary?.month_covered_seconds} expected={summary?.month_expected_seconds} />
      </div>
      <Panel className="min-w-0">
        <TimeSeriesChart points={powerPoints(telemetry)} field="watts" from={range?.start} through={range?.end} binSeconds={range?.binSeconds}
          headline={stats?.samples ? { label: 'Average of the last 24 hours', value: formatWatts(stats.mean_watts), hint: `Between ${formatWatts(stats.min_watts)} and ${formatWatts(stats.max_watts)}, ${quantity(Number(stats.samples), 0)} readings` } : null}
          label="Server power over the last 24 hours" empty={panel.state === 'unsupported' ? 'This iLO keeps no record of its power.' : 'No readings in the last 24 hours.'}
          formatValue={formatWatts} detail={(point) => `Average of the interval, between ${formatWatts(point.low)} and ${formatWatts(point.high)}`}
          markers={changes} markerText={change} />
        {changes.length > 0 && <p className="mt-2 text-xs text-gray-400">Dashed lines mark a change of the power mode. The pale band runs from the lowest to the highest reading.</p>}
      </Panel>
      <Fold title="Temperatures, fans and power supplies">
        <Panel>
          <p className="mb-3 text-xs text-gray-400">{latest ? `${latest.stale ? 'Stale, read' : 'Read'} ${formatAge(latest.ageSeconds)} ago` : 'No reading yet'}{health?.limited ? '. The list of sensors is cut short.' : ''}</p>
          <div className="grid gap-x-8 gap-y-5 md:grid-cols-3">
            <Sensors title="Temperatures" availability={healthAvailability(latest, capabilities.temperatures, health?.temperatures)} items={health?.temperatures} format={(item) => withHealth(formatTemperature(item), item)} />
            <Sensors title="Fans" availability={healthAvailability(latest, capabilities.fans, health?.fans)} items={health?.fans} format={(item) => withHealth(formatFan(item), item)} />
            <Sensors title="Power supplies" availability={healthAvailability(latest, capabilities.powerSupplies, health?.powerSupplies)} items={health?.powerSupplies} format={(item) => item.health || item.state || 'Unknown'}>
              <Fact label="Redundancy">{redundancy}</Fact>
            </Sensors>
          </div>
        </Panel>
      </Fold>
    </>}
  </section>;
}
