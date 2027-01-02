import { capital, localTime, markerPositions, modeLabel, quantity, reasonText } from '../../utils/energyView.js';
import { Empty, Loading } from '../Callout.jsx';
import Fold from '../Fold.jsx';
import { Panel, Section } from '../sections.jsx';
import Table from '../Table.jsx';
import { Segmented } from '../Tabs.jsx';
import TimeSeriesChart from './TimeSeriesChart.jsx';

const exactKwh = new Intl.NumberFormat('da-DK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const covered = (point) => (point.expectedSeconds > 0 ? point.coveredSeconds / point.expectedSeconds : null);
const markerText = (marker) => `${modeLabel(marker.mode)} (${reasonText(marker.reason)})`;

/** What the servers drew over the last day or week: watts as a line, energy as bars. */
export default function HistorySection({ history, pending, range, onRange }) {
  const points = history?.points || [];
  const energy = history?.energy?.points || [];
  const bin = history?.energy?.binSeconds;
  const markers = markerPositions(history?.modeChanges, history?.from, history?.through);
  const period = range === '24h' ? 'the last 24 hours' : 'the last 7 days';
  const watts = points.map((point) => point.watts).filter(Number.isFinite);
  const kwh = energy.map((point) => point.kwh).filter(Number.isFinite);
  const power = watts.length ? { label: 'Average', value: `${quantity(watts.reduce((sum, value) => sum + value, 0) / watts.length, 0)} W`, hint: `Between ${quantity(Math.min(...watts), 0)} and ${quantity(Math.max(...watts), 0)} W` } : null;
  const used = kwh.length ? { label: 'In total', value: `${quantity(kwh.reduce((sum, value) => sum + value, 0), 2)} kWh`, hint: `At most ${quantity(Math.max(...kwh), 2)} kWh in ${range === '24h' ? 'an hour' : 'two hours'}` } : null;
  const chart = { from: history?.from, through: history?.through, binSeconds: bin };
  return (
    <Section title="Power and energy" about={`All measured servers, ${period}.${points.length || energy.length ? ' Point at a chart to read exact values.' : ''}`}
      actions={<Segmented label="Period" value={range} onChange={onRange} options={[{ value: '24h', label: '24 hours' }, { value: '7d', label: '7 days' }]} />}>
      {pending ? <Loading label="Loading the power history…" /> : !history ? <Empty title="The power history is not available right now" /> : <>
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="Power" className="min-w-0">
            <TimeSeriesChart {...chart} headline={power} points={points} field="watts" empty="No power has been measured yet."
              label={`Server power over ${period}${markers.length ? `, with ${markers.length} mode changes` : ''}`} formatValue={(watts) => `${quantity(watts, 0)} W`}
              detail={(point) => `${point.measuredHosts} server${point.measuredHosts === 1 ? '' : 's'} measured, average for the interval`} markers={markers} markerText={markerText} />
          </Panel>
          <Panel title={range === '24h' ? 'Energy per hour' : 'Energy per two hours'} className="min-w-0">
            <TimeSeriesChart {...chart} headline={used} kind="bar" points={energy} field="kwh" empty="No energy has been measured yet."
              label={`Server energy over ${period}`} formatValue={(kwh) => `${exactKwh.format(kwh)} kWh`} faded={(point) => covered(point) !== null && covered(point) < 0.8}
              detail={(point) => (covered(point) === null ? 'Coverage unknown' : `${quantity(covered(point) * 100, 0)}% of the interval measured`)} />
            {energy.some((point) => covered(point) !== null && covered(point) < 0.8) && <p className="mt-2 text-xs text-gray-400">Pale bars were measured for less than 80% of the time.</p>}
          </Panel>
        </div>
        {points.length > 0 && <Fold title="Power as a table">
          <div className="max-h-96 overflow-y-auto"><Table label="Power readings" rows={points} rowKey="at" columns={[
            { key: 'at', title: 'Time', render: (point) => localTime(point.at) },
            { key: 'watts', title: 'Watts', mono: true, align: 'right', render: (point) => quantity(point.watts, 0) },
            { key: 'servers', title: 'Servers measured', align: 'right', render: (point) => point.measuredHosts },
          ]} /></div>
        </Fold>}
        {energy.length > 0 && <Fold title="Energy as a table">
          <div className="max-h-96 overflow-y-auto"><Table label="Energy by interval" rows={energy} rowKey="at" columns={[
            { key: 'at', title: 'Time', render: (point) => localTime(point.at) },
            { key: 'kwh', title: 'kWh', mono: true, align: 'right', render: (point) => quantity(point.kwh, 3) },
            { key: 'coverage', title: 'Measured', align: 'right', render: (point) => (covered(point) === null ? 'Unknown' : `${quantity(covered(point) * 100, 0)}%`) },
          ]} /></div>
        </Fold>}
        {markers.length > 0 && <Fold title="Mode changes" count={markers.length}>
          <Table label="Mode changes" rows={markers} rowKey={(marker) => `${marker.at}-${marker.mode}`} columns={[
            { key: 'at', title: 'Time', render: (marker) => localTime(marker.at) },
            { key: 'mode', title: 'Mode', render: (marker) => modeLabel(marker.mode) },
            { key: 'reason', title: 'Why', render: (marker) => capital(reasonText(marker.reason)) },
          ]}>Dashed lines in the chart mark these. The power before and after is an observation, not proof of savings.</Table>
        </Fold>}
      </>}
    </Section>
  );
}
