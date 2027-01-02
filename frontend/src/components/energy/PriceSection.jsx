import { basisLabel, hourTime, localTime, quantity } from '../../utils/energyView.js';
import { Empty, Loading } from '../Callout.jsx';
import Fold from '../Fold.jsx';
import { Panel, Section } from '../sections.jsx';
import Table from '../Table.jsx';
import TimeSeriesChart from './TimeSeriesChart.jsx';

// What the curve shows, in one or two sentences. Hours without a published price are never filled in.
function curveNote(series, points) {
  if (!points.length) return '';
  const last = points[points.length - 1];
  const continuous = series.knownThrough && Date.parse(series.knownThrough) + 1 >= Date.parse(last.endAt || last.at);
  const known = continuous ? ` Published until ${localTime(series.knownThrough)}.` : ' Hours that are not published are left blank.';
  if (!series.source) return `More than one contract applies here; every hour uses the one in force then.${known}`;
  if (series.source === 'fixed_contract') return `The fixed rate of the contract, not a spot price.${known}`;
  return `Day-ahead prices${series.area ? ` for ${series.area}` : ''}. Later hours are left blank, not estimated.${known}`;
}

const pointNote = (point) => {
  const text = point.source === 'fixed_contract' ? (point.projected ? 'Agreed rate, still ahead' : 'Agreed rate') : (point.projected ? 'Published, still ahead' : 'Already past');
  return point.area ? `${text}, ${point.area}` : text;
};

/** What a kWh costs now and in the hours that are published. */
export default function PriceSection({ price, series, pending }) {
  const points = (series?.points || []).filter((point) => Number.isFinite(point.orePerKwh)).map((point) => ({ ...point, krPerKwh: point.orePerKwh / 100 }));
  const known = price?.orePerKwh != null;
  const headline = { label: 'Now', value: known ? `${quantity(price.orePerKwh / 100, 3)} kr./kWh` : 'Unknown',
    hint: known ? price.validUntil && `Until ${localTime(price.validUntil)}` : price?.basis && 'A part of the price for this hour is missing.' };
  return (
    <Section title="Electricity price" about={[price?.basis && `${basisLabel(price.basis)}.`, points.length > 0 && 'Point at the chart to read exact values.'].filter(Boolean).join(' ')}>
      {pending ? <Loading label="Loading the prices…" /> : !series ? <Empty title="The prices are not available right now" /> : <>
        <Panel>
          <TimeSeriesChart headline={headline} points={points} field="krPerKwh" from={series.from} through={series.through} binSeconds={900} hourly step
            empty={series.status === 'unavailable' ? 'No electricity contract is set up.' : 'No prices are published yet.'}
            label="Published electricity price, including hours already published ahead"
            formatValue={(value) => `${quantity(value, 3)} kr./kWh`}
            detail={pointNote}
            guide={series.now ? { at: series.now, label: 'Now' } : null} />
          {points.length > 0 && <p className="mt-2 text-xs text-gray-400">{curveNote(series, points)}</p>}
        </Panel>
        {points.length > 0 && <Fold title="Prices as a table">
          <div className="max-h-96 overflow-y-auto"><Table label="Electricity price by interval" rows={points} rowKey={(point) => `${point.at}-${point.endAt || ''}`} columns={[
            { key: 'at', title: 'From', render: (point) => hourTime(point.at) },
            { key: 'endAt', title: 'Until', render: (point) => (point.endAt ? hourTime(point.endAt) : '') },
            { key: 'price', title: 'kr./kWh', mono: true, align: 'right', render: (point) => quantity(point.krPerKwh, 3) },
            { key: 'when', title: 'When', render: (point) => (point.projected ? 'Ahead' : 'Past') },
          ]} /></div>
        </Fold>}
      </>}
    </Section>
  );
}
