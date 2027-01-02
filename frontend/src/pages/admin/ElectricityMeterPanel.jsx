import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api.js';
import Callout, { Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input, Select } from '../../components/Field.jsx';
import { Button, Fact, Panel, Row, Rows, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useIdentityCheck from '../../hooks/useIdentityCheck.jsx';
import { codeText, failureText } from '../../utils/energyErrors.js';
import { localTime, quantity, savedMeterId } from '../../utils/energyView.js';

const SCOPES = { household: 'The whole household', dedicated_lab: 'Only the lab' };

// Connects the owner's electricity meter through ElOverblik and shows how the import is doing.
export default function ElectricityMeterPanel() {
  const confirm = useConfirm();
  const toast = useToast();
  const { run, busy, dialog } = useIdentityCheck();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [meters, setMeters] = useState(null);
  const [metersError, setMetersError] = useState('');
  const [token, setToken] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [meterId, setMeterId] = useState('');
  const [scope, setScope] = useState('household');
  const [period, setPeriod] = useState({ from: '', to: '' });
  const scopeSeeded = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const { data } = await api.get('/admin/energy-data/status');
      setStatus(data); setError('');
      // Show the saved choice on load, but never replace an unsaved edit when a
      // later action refreshes the status.
      if (!scopeSeeded.current) { scopeSeeded.current = true; if (data.scope) setScope(data.scope); }
      if (!data.configured) return;
      try {
        const list = (await api.get('/admin/energy-data/meters')).data.meters;
        setMeters(list); setMetersError('');
        setMeterId((current) => current || savedMeterId(list, data.selectedMeter));
      } catch (err) { setMeters((old) => old ?? []); setMetersError(failureText(err, 'The meters could not be loaded.')); }
    } catch (err) { setError(failureText(err, 'The state of the meter could not be loaded.')); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  // Connection, meter and disconnect need a recent password and code.
  const act = (key, path, body, done, { failed = toast.error, then } = {}) => run(key, () => api.post(`/admin/energy-data/${path}`, body), {
    done: async () => { toast.success(done); then?.(); await refresh(); },
    failed: (err) => failed(failureText(err, 'That did not work.')),
  });
  const connect = (event) => {
    event.preventDefault();
    setTokenError('');
    act('connection', 'connection', { refreshToken: token }, 'Connected. Choose the meter to import next.', { failed: setTokenError, then: () => { setToken(''); setMeterId(''); } });
  };
  const purge = async () => {
    if (await confirm({ title: 'Delete the meter history?', message: 'This disconnects the meter and deletes every imported reading and charge for good. Finalized months keep their cost.', confirmLabel: 'Delete history', danger: true })) act('disconnect', 'disconnect', { purgeHistory: true }, 'Disconnected, and the history is deleted.');
  };

  if (!status) return error ? <ErrorCallout error={error} /> : <Loading label="Loading the meter…" rows={4} />;
  const { configured, enabled, attention, coverage, backfill, charges, retry } = status;
  const gaps = [...(status.skippedRanges || []).map((item) => ({ ...item, why: `Skipped after repeated failures: ${codeText(item.code)}` })), ...(status.gaps || []).map((item) => ({ ...item, why: 'Readings are missing' }))];
  const [tone, word] = attention ? ['danger', 'Paused'] : enabled ? ['ok', 'On'] : ['off', 'Off'];
  const undecided = !enabled || meterId !== savedMeterId(meters, status.selectedMeter) || scope !== status.scope;

  return <>
    <ErrorCallout error={error} />
    {attention && <Callout role="alert" tone="danger" title="The import is paused">
      {attention.code === 'RECONNECT_REQUIRED' ? 'ElOverblik did not accept the refresh token. Paste a new one below.' : 'The meter is not linked to the token any more. Check the link in ElOverblik, then choose the meter again.'} Since {localTime(attention.since)}.
    </Callout>}

    {configured && <Section title="Import" about="Readings come from ElOverblik every six hours." actions={<Button busy={busy === 'sync'} disabled={!!busy || !enabled} onClick={() => act('sync', 'sync', {}, 'The import is done.')}>Import now</Button>}>
      <Panel title={status.selectedMeter ? <>Meter <span className="font-mono">{status.selectedMeter}</span></> : 'No meter chosen'} actions={<Status tone={tone}>{word}</Status>}>
        <dl className="grid gap-x-8 md:grid-cols-2 md:[&>*:nth-child(2)]:border-t-0">
          <Fact label="Last import">{status.lastSuccessAt ? localTime(status.lastSuccessAt) : 'Never'}</Fact>
          <Fact label="Last try">{status.lastAttemptAt ? localTime(status.lastAttemptAt) : 'Never'}</Fact>
          <Fact label="Next try">{retry?.retryAfterUntil ? `ElOverblik asked to wait until ${localTime(retry.retryAfterUntil)}` : retry?.nextAttemptAt ? localTime(retry.nextAttemptAt) : 'Planned'}</Fact>
          <Fact label="Last problem">{status.lastErrorCode ? `${codeText(status.lastErrorCode)}${retry?.consecutiveFailures ? ` Failed ${retry.consecutiveFailures} time${retry.consecutiveFailures === 1 ? '' : 's'} in a row.` : ''}` : 'None'}</Fact>
          <Fact label="Readings from">{coverage?.earliestIntervalStart ? localTime(coverage.earliestIntervalStart) : 'No readings yet'}</Fact>
          <Fact label="Readings until">{coverage?.earliestIntervalStart ? localTime(coverage.latestIntervalEnd) : 'No readings yet'}</Fact>
          <Fact label="Number of readings">{quantity(coverage?.intervals ?? 0, 0)}{coverage?.unknownValues > 0 && `, ${quantity(coverage.unknownValues, 0)} without a value`}</Fact>
          <Fact label="Older readings">{backfill?.inProgress ? `Still being imported${backfill.cursor ? `, next from ${localTime(backfill.cursor)}` : ''}` : 'All imported'}</Fact>
          <Fact label="Charges">{charges?.available ? `Read ${localTime(charges.lastObservedAt)}, ${charges.observedVersions} version${charges.observedVersions === 1 ? '' : 's'}` : 'Not available; readings are imported anyway'}</Fact>
        </dl>
      </Panel>
      {gaps.length > 0 && <Table label="Gaps in the readings" rows={gaps} rowKey={(gap) => `${gap.why}-${gap.from}`} columns={[
        { key: 'why', title: 'Gap', render: (gap) => gap.why },
        { key: 'from', title: 'From', render: (gap) => localTime(gap.from) },
        { key: 'to', title: 'Until', render: (gap) => localTime(gap.to) },
      ]} />}
    </Section>}

    {configured && <Section title="Meter" about="Importing starts as soon as you choose one.">
      <ErrorCallout error={metersError} />
      <Panel>
        <form className="flex flex-wrap items-end gap-4" onSubmit={(event) => { event.preventDefault(); act('meter', 'meter', { meterId, scope }, 'Saved. The import is on.'); }}>
          <Field label="Meter" className="min-w-56 flex-1"><Select mono value={meterId} disabled={!meters} onChange={(event) => setMeterId(event.target.value)}>
            <option value="">{meters ? 'Choose a meter' : 'Loading the meters…'}</option>
            {(meters || []).filter((meter) => meter.hasRelation).map((meter) => <option key={meter.id} value={meter.id}>••••{meter.id.slice(-4)} ({meter.type || 'meter'})</option>)}
          </Select></Field>
          <Field label="What it measures" className="min-w-56 flex-1"><Select value={scope} onChange={(event) => setScope(event.target.value)}>{Object.entries(SCOPES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select></Field>
          <Button type="submit" kind={undecided ? 'primary' : 'plain'} busy={busy === 'meter'} disabled={!!busy || !meterId}>Use this meter</Button>
        </form>
      </Panel>
    </Section>}

    {configured && <Section title="Import a period again" about="For days that are missing or were corrected by the grid company.">
      <Panel>
        <form className="flex flex-wrap items-end gap-4" onSubmit={(event) => { event.preventDefault(); act('resync', 'sync', period, 'The period is imported again.'); }}>
          <Field label="From" className="w-44"><Input type="date" required value={period.from} onChange={(event) => setPeriod((old) => ({ ...old, from: event.target.value }))} /></Field>
          <Field label="Until, not included" className="w-44"><Input type="date" required value={period.to} onChange={(event) => setPeriod((old) => ({ ...old, to: event.target.value }))} /></Field>
          <Button type="submit" busy={busy === 'resync'} disabled={!!busy || !enabled}>Import again</Button>
          <p className="basis-full text-xs text-gray-400">At most 31 days at a time.</p>
        </form>
      </Panel>
    </Section>}

    <Section title={configured ? 'ElOverblik' : 'Connect ElOverblik'} about="ElOverblik keeps the readings of every Danish electricity meter. Create a refresh token for the customer API there and paste it here. It is stored encrypted, and no MitID is needed.">
      <Panel>
        <form className="space-y-4" onSubmit={connect}>
          <div className="flex flex-wrap items-end gap-4">
            <Field label={configured ? 'New refresh token' : 'Refresh token'} className="min-w-64 flex-1"><Input type="password" mono autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} /></Field>
            <Button type="submit" kind={configured ? 'plain' : 'primary'} busy={busy === 'connection'} disabled={!!busy || !token}>Test and save</Button>
          </div>
          {configured && <p className="text-xs text-gray-400">A new token stops the import until you choose the meter again.</p>}
          <ErrorCallout error={tokenError} />
        </form>
      </Panel>
    </Section>

    {configured && <Section title="Disconnect">
      <Rows>
        <Row title="Disconnect and keep the history" about="Forgets the token and stops the import. The readings stay."><Button kind="danger" busy={busy === 'keep'} disabled={!!busy} onClick={() => act('keep', 'disconnect', {}, 'Disconnected. The history is kept.')}>Disconnect</Button></Row>
        <Row title="Disconnect and delete the history" about="Also deletes every imported reading and charge for good."><Button kind="danger" busy={busy === 'disconnect'} disabled={!!busy} onClick={purge}>Delete history</Button></Row>
      </Rows>
    </Section>}
    {dialog}
  </>;
}
