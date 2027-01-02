import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';

// One row per way a member can contribute. `ready` is whether the method can be
// switched on at all; `enabled` is null while unknown.
function methodRows({ paypal, kofi, bank }) {
  return [
    { key: 'paypal', name: 'PayPal', detail: 'Once or every month, on the page Support the lab.',
      enabled: paypal ? paypal.enabled === true : false, ready: paypal?.configured === true, setup: '/admin/paypal/paypal' },
    { key: 'kofi', name: 'Ko-fi', detail: 'A link to your Ko-fi page. Payments are matched to members by email.',
      enabled: kofi ? kofi.enabled === true : null, ready: kofi?.configured === true, setup: '/admin/paypal/ko-fi' },
    { key: 'bank', name: 'Bank transfer', what: 'bank transfers', detail: 'Members report a transfer. It counts once you confirm it.',
      enabled: bank, ready: true, setup: '/admin/paypal/transfers' },
  ];
}

// The owner's switches for what members are offered. Only methods that are on
// appear on the Support page; with none on, the page is hidden from members.
export default function SupportMethodsPanel({ paypal, kofi, bank, loading, busy, onToggle }) {
  const rows = methodRows({ paypal, kofi, bank });
  const on = rows.filter((row) => row.enabled === true).map((row) => row.what || row.name);
  const known = !loading && rows.every((row) => row.enabled !== null);
  return <Section title="Ways to contribute" about="Members see only what is on.">
    <Rows>
      {rows.map((row) => <Row key={row.key} title={row.name} about={row.detail}>
        {loading || row.enabled === null ? <span className="text-[13px] text-gray-400">…</span> : <Status tone={row.enabled ? 'ok' : 'off'}>{row.enabled ? 'On' : row.ready ? 'Off' : 'Not set up'}</Status>}
        <Button size="small" to={row.setup} aria-label={`${row.ready ? 'Settings' : 'Set up'}: ${row.name}`}>{row.ready ? row.key === 'bank' ? 'Reports' : 'Settings' : 'Set up'}</Button>
        <Button size="small" busy={busy === `method-${row.key}`} disabled={!!busy || loading || row.enabled === null || (!row.enabled && !row.ready)}
          onClick={() => onToggle(row.key, !row.enabled)}>{`Turn ${row.enabled ? 'off' : 'on'} ${row.what || row.name}`}</Button>
      </Row>)}
    </Rows>
    {known && <p role="status" className={`text-xs ${on.length ? 'text-gray-400' : 'text-yellow-400'}`}>
      {on.length ? `Members are offered: ${on.join(', ')}.` : 'Nothing is on, so members do not see the page Support the lab. Who still has a subscription can open it to cancel.'}
    </p>}
  </Section>;
}
