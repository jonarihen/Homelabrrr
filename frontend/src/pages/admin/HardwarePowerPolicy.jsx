import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import DayPicker from '../../components/DayPicker.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import Fold from '../../components/Fold.jsx';
import FormDialog from '../../components/FormDialog.jsx';
import { Button, Panel, Row, Rows } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import TimezoneField from '../../components/TimezoneField.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { capital, hourTime, localTime, quantity, reasonText } from '../../utils/energyView.js';
import { manualPowerDurationRequest } from '../../utils/manualPowerDuration.js';
import { displayNode } from '../../utils/nodeRef.js';
import { POWER_MODES, controlStatusLines, modeLabel, outcomeLabel, policyRequest } from '../../utils/powerPolicyView.js';

const ALL = '/admin/power-control/global/pause';
const FEW = 48;
const TONES = { warning: 'warning', error: 'danger', info: 'info' };
const suggested = () => [
  { days: 0b0111110, start: '16:00', end: '02:00', mode: 'high' },
  { days: 0b1000001, start: '12:00', end: '22:00', mode: 'high' },
];
const fresh = (policy) => ({ ...policy, schedule: structuredClone(policy.schedule), pricePolicy: structuredClone(policy.pricePolicy) });
const same = (a, b) => JSON.stringify({ ...policyRequest(a), version: 0 }) === JSON.stringify({ ...policyRequest(b), version: 0 });

function ModeSelect({ value, onChange, omitHigh = false, placeholder = null }) {
  return <Select value={value || ''} onChange={(event) => onChange(event.target.value || undefined)}>
    {placeholder && <option value="">{placeholder}</option>}
    {POWER_MODES.filter(([mode]) => !omitHigh || mode !== 'high').map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
  </Select>;
}

// What the rules would do over the next seven days. Reading only.
function Preview({ preview }) {
  const [all, setAll] = useState(false);
  const timeline = preview.sevenDayPreview;
  const segments = timeline?.segments || [];
  return <section className="space-y-3" aria-label="Seven-day power mode preview">
    <h4 className="text-sm font-medium text-gray-100">The next seven days, {preview.draft ? 'with the rules above, which are not saved' : 'with the saved rules'}</h4>
    <div className="space-y-1 text-[13px] text-gray-400">
      <p>Now the server is in {modeLabel(preview.observedMode)}. Chosen: {preview.selectedMode ? modeLabel(preview.selectedMode) : 'no automatic change'} ({reasonText(preview.reason)}).</p>
      {preview.ifEnabled && preview.reason === 'disabled' && <p>If live control and automation were on: {modeLabel(preview.ifEnabled.selectedMode)} ({reasonText(preview.ifEnabled.reason)}).</p>}
      <p>Next change of the weekly schedule: {timeline?.nextScheduleTransition ? hourTime(timeline.nextScheduleTransition) : 'not known'}. Next known change of the mode: {timeline?.nextKnownTransition ? hourTime(timeline.nextKnownTransition) : 'not known'}.</p>
      {preview.policyError && <p className="text-red-400">The saved policy is not valid: {preview.policyError}. Until it is corrected, automation only lowers the mode.</p>}
      <p>What comes after the published prices is unknown. Nothing is changed by looking at this.</p>
    </div>
    <Table label="Power mode over the next seven days" rows={all ? segments : segments.slice(0, FEW)} rowKey="startUtc" empty={<Empty title="Nothing planned in the next seven days" />} columns={[
      { key: 'from', title: 'From', render: (segment) => hourTime(segment.startUtc) },
      { key: 'until', title: 'Until', render: (segment) => hourTime(segment.endUtc) },
      { key: 'mode', title: 'Mode', render: (segment) => (segment.futurePriceUnknown ? <span className="text-yellow-400">Unknown after the published prices</span> : modeLabel(segment.selectedMode)) },
      { key: 'why', title: 'Why', render: (segment) => capital(reasonText(segment.reason)) },
      { key: 'base', title: 'Weekly schedule', render: (segment) => modeLabel(segment.baseMode) },
      { key: 'price', title: 'kr./kWh', mono: true, align: 'right', render: (segment) => (segment.priceDkkPerKwh == null ? 'Unknown' : quantity(Number(segment.priceDkkPerKwh), 4)) },
    ]}>
      {segments.length > FEW && <><span>{all ? `All ${segments.length}` : `The first ${FEW} of ${segments.length}`}</span><Button size="small" onClick={() => setAll((value) => !value)}>{all ? 'Show fewer' : 'Show all'}</Button></>}
    </Table>
  </section>;
}

function ManualDialog({ node, scheduled, ...dialog }) {
  const [mode, setMode] = useState('low');
  const [kind, setKind] = useState('minutes');
  const [minutes, setMinutes] = useState(180);
  return <FormDialog {...dialog} title={`Set the mode of ${node}`} submit="Apply now" onSubmit={() => dialog.onSubmit(manualPowerDurationRequest(mode, kind, minutes))}>
    <p className="text-[13px] text-gray-400">This changes the server itself, at once. It goes before the weekly schedule and the price rules, and never restarts the server or a VM.</p>
    <Field label="Mode"><ModeSelect value={mode} onChange={setMode} /></Field>
    {mode === 'high' && <Callout tone="warning">High by hand also ignores the upper price limit.</Callout>}
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="For how long" hint={scheduled ? undefined : 'Without a saved weekly schedule there is no next change to wait for.'}><Select value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="minutes">A number of minutes</option>
        <option value="next_schedule_boundary" disabled={!scheduled}>Until the weekly schedule changes</option>
        <option value="until_cleared">Until I clear it</option>
      </Select></Field>
      {kind === 'minutes' && <Field label="Minutes"><Input type="number" required min="1" max="1440" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))} /></Field>}
    </div>
  </FormDialog>;
}

function PriceLimit({ rule, title, label, hint, onChange, children }) {
  return <div className="space-y-4 border-t border-gray-800 pt-4">
    <Checkbox label={title} checked={rule.enabled} onChange={(event) => onChange({ enabled: event.target.checked })} />
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label={label}><Input mono inputMode="decimal" value={rule.threshold} onChange={(event) => onChange({ threshold: event.target.value })} /></Field>
      <Field label="Margin, kr./kWh" hint={hint}><Input mono inputMode="decimal" value={rule.hysteresis} onChange={(event) => onChange({ hysteresis: event.target.value })} /></Field>
      {children}
    </div>
  </div>;
}

/** How the portal changes the power mode of a real server: whether it may, when, and what it did. */
export default function HardwarePowerPolicy({ connection, onConnectionChange }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [record, setRecord] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [manual, setManual] = useState(false); // the dialog
  const [preview, setPreview] = useState(null);
  const [operations, setOperations] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const url = `/admin/power-control/${connection.id}`;
  const node = displayNode(connection.node_ref);

  // Rules that are being edited stay when something else on the server changes,
  // unless the saved rules themselves are not the ones the edit began with.
  const take = useCallback((data, before) => {
    setRecord(data);
    setDraft((old) => (old && before && same(before, data.policy) && !same(old, before) ? { ...old, version: data.policy.version } : fresh(data.policy)));
  }, []);
  const load = useCallback(() => {
    setLoadFailed(false); setError('');
    api.get(url).then(({ data }) => { if (!data.policy) throw new Error('no policy'); take(data); }).catch(() => setLoadFailed(true));
  }, [url, take]);
  useEffect(() => { load(); }, [load]);

  const say = (err) => setError(err.response?.data?.error || 'That did not work. Try again.');
  // Something that changes the server or its rules; what is on screen is read again afterwards.
  const act = async (key, request, done) => {
    setBusy(key); setError('');
    try {
      const answer = await request();
      toast.success(typeof done === 'function' ? done(answer?.data) : done);
      take((await api.get(url)).data, record.policy);
      return true;
    } catch (err) { say(err); return false; }
    finally { setBusy(''); }
  };
  const look = async (key, request, show) => {
    setBusy(key); setError('');
    try { show((await request()).data); } catch (err) { say(err); } finally { setBusy(''); }
  };
  const mutate = (key, path, body, done) => act(key, () => api.post(`${url}/${path}`, { version: record.policy.version, ...body }), done);
  const control = async (enable) => {
    if (enable && !await confirm({ title: `Turn on live control for ${node}?`, message: 'The portal then changes the iLO Power Regulator of this server by itself, as the rules say. The server and its VMs keep running.', confirmLabel: 'Turn on live control' })) return;
    if (await act('control', () => api.post(`${url}/${enable ? 'enable' : 'disable'}`, enable ? { acknowledgeLiveControl: true } : {}), enable ? 'Live control is on.' : 'Live control is off. A request that was already sent cannot be taken back.')) onConnectionChange({ ...connection, control_enabled: enable });
  };
  const loadOperations = () => look('history', () => api.get(`${url}/operations`), (data) => setOperations(data.operations));

  const heading = <h3 className="text-sm font-medium text-gray-100">Power mode</h3>;
  if (!draft || !record) return <section className="space-y-3" aria-label="Power mode">{heading}
    {loadFailed ? <><ErrorCallout error="The rules for the power mode could not be loaded." /><Button size="small" onClick={load}>Try again</Button></> : <Loading label="Loading the rules for the power mode…" />}
  </section>;

  const { policy: saved, controlEnabled, globalPaused, capability } = record;
  const { schedule, pricePolicy: price } = draft;
  const change = (part, patch) => setDraft((old) => ({ ...old, [part]: { ...old[part], ...patch } }));
  const rule = (name) => (patch) => change('pricePolicy', { [name]: { ...price[name], ...patch } });
  const setWindow = (index, patch) => change('schedule', { windows: schedule.windows.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
  const [automation, automationTone] = saved.paused ? ['Paused', 'warning'] : saved.driftHold ? ['Waiting for you', 'warning'] : !saved.automationEnabled ? ['Not allowed', 'off'] : ['On', 'ok'];
  const unsaved = !same(draft, saved);
  return <section className="space-y-3" aria-label="Power mode">
    {heading}
    <ErrorCallout error={error} />
    {controlStatusLines(saved).map((line) => <Callout key={line.text} tone={TONES[line.tone]}>{line.text}</Callout>)}
    <Rows>
      <Row title="Live control" about={controlEnabled ? 'The portal may change the mode of this server. Turning it off stops every change; a request that was already sent cannot be taken back.' : capability === 'supported' ? 'The portal only reads. Turn it on to let the portal change the mode of this server; the server and its VMs keep running.' : 'This iLO cannot change the mode while the server runs, or has not been tested yet.'}>
        <Status tone={controlEnabled ? 'ok' : 'off'}>{controlEnabled ? 'On' : 'Off'}</Status>
        {controlEnabled ? <Button size="small" kind="danger" busy={busy === 'control'} disabled={!!busy} onClick={() => control(false)}>Turn off live control</Button>
          : <Button size="small" busy={busy === 'control'} disabled={!!busy || capability !== 'supported'} onClick={() => control(true)}>Turn on live control</Button>}
      </Row>
      <Row title="Automation on this server" about="Follows the weekly schedule and the price rules below. Pausing leaves the mode as it is.">
        <Status tone={automationTone}>{automation}</Status>
        {saved.driftHold && <Button size="small" disabled={!!busy} busy={busy === 'drift'} onClick={() => mutate('drift', 'resume-drift', {}, (data) => (data?.adoptedMode ? `Automation goes on. It starts from ${modeLabel(data.adoptedMode)}, the mode the iLO is in.` : 'Automation goes on.'))}>Accept the change and resume</Button>}
        <Button size="small" busy={busy === 'pause'} disabled={!!busy} onClick={() => mutate('pause', 'pause', { paused: !saved.paused }, saved.paused ? 'Automation goes on.' : 'Automation on this server is paused.')}>{saved.paused ? 'Resume' : 'Pause'}</Button>
      </Row>
      <Row title="Automation on all servers" about="One switch for every server at once.">
        <Status tone={globalPaused ? 'warning' : 'ok'}>{globalPaused ? 'Paused' : 'On'}</Status>
        <Button size="small" busy={busy === 'all'} disabled={!!busy} onClick={() => act('all', () => api.post(ALL, { paused: !globalPaused }), globalPaused ? 'Automation goes on, on every server.' : 'Automation is paused on every server.')}>{globalPaused ? 'Resume all' : 'Pause all'}</Button>
      </Row>
      <Row title="Mode by hand" about={saved.manualMode ? `${modeLabel(saved.manualMode)} until ${saved.manualExpiresAt ? localTime(saved.manualExpiresAt) : 'you clear it'}. It goes before the schedule and the price rules.` : controlEnabled ? 'Goes before the schedule and the price rules for a while.' : 'Needs live control.'}>
        {saved.manualMode && <Button size="small" busy={busy === 'clear'} disabled={!!busy} onClick={() => act('clear', () => api.delete(`${url}/manual`, { data: { version: saved.version } }), 'The mode follows the rules again.')}>Clear</Button>}
        <Button size="small" disabled={!!busy || !controlEnabled} onClick={() => { setError(''); setManual(true); }}>Set a mode</Button>
      </Row>
      <Row title="Last mode set" about={saved.lastOutcomeAt ? `${outcomeLabel(saved.lastOutcome)}, ${localTime(saved.lastOutcomeAt)}` : outcomeLabel(saved.lastOutcome)}>
        <span className="text-[13px] text-gray-100">{saved.lastVerifiedMode ? modeLabel(saved.lastVerifiedMode) : 'Unknown'}</span>
      </Row>
    </Rows>
    {manual && <ManualDialog node={node} scheduled={saved.schedule.enabled} busy={busy === 'manual'} error={error} onClose={() => setManual(false)}
      onSubmit={async (body) => { if (await mutate('manual', 'manual', body, `${modeLabel(body.mode)} is requested. The iLO is read again to check it.`)) setManual(false); }} />}

    <Fold title={`Weekly schedule and price rules${unsaved ? ', not saved yet' : ''}`}>
      <Panel>
        <form className="space-y-6" onSubmit={(event) => { event.preventDefault(); act('save', () => api.put(url, policyRequest(draft)), 'The rules are saved. They change the server only while live control is on.').then((ok) => ok && setPreview(null)); }}>
          <div className="space-y-4">
            <Checkbox label="Change the mode by a weekly schedule" checked={schedule.enabled} onChange={(event) => change('schedule', { enabled: event.target.checked })} />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <TimezoneField value={schedule.timezone} onChange={(timezone) => change('schedule', { timezone })} />
              <Field label="Mode outside these times"><ModeSelect value={schedule.defaultMode} onChange={(mode) => change('schedule', { defaultMode: mode })} /></Field>
            </div>
            {schedule.windows.map((window, index) => <fieldset key={index} className="space-y-4 border-t border-gray-800 pt-4">
              <legend className="sr-only">Time {index + 1}</legend>
              <div className="grid gap-4 lg:grid-cols-2">
                <DayPicker value={window.days} onChange={(days) => setWindow(index, { days })} />
                <div className="grid grid-cols-2 items-start gap-4 sm:grid-cols-3">
                  <Field label="From"><Input type="time" value={window.start} onChange={(event) => setWindow(index, { start: event.target.value })} /></Field>
                  <Field label="Until"><Input type="time" value={window.end} onChange={(event) => setWindow(index, { end: event.target.value })} /></Field>
                  <Field label="Mode" className="max-sm:col-span-2"><ModeSelect value={window.mode} onChange={(mode) => setWindow(index, { mode })} /></Field>
                </div>
              </div>
              <Button size="small" onClick={() => change('schedule', { windows: schedule.windows.filter((_, i) => i !== index) })} aria-label={`Remove time ${index + 1}`}>Remove</Button>
            </fieldset>)}
            {schedule.windows.length === 0 && <p className="text-[13px] text-gray-400">No times yet.</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="small" onClick={() => change('schedule', { windows: [...schedule.windows, { days: 2, start: '16:00', end: '22:00', mode: 'high' }] })}>Add a time</Button>
              <Button size="small" onClick={() => change('schedule', { windows: suggested(), timezone: 'Europe/Copenhagen', defaultMode: 'low' })}>Use the suggested times</Button>
              <p className="basis-full text-xs text-gray-400">Suggested: High from 16:00 to 02:00 on weekdays and from 12:00 to 22:00 on weekends, Low otherwise. A time that runs past midnight belongs to the day it starts.</p>
            </div>
          </div>

          <div className="space-y-4 border-t border-gray-800 pt-6">
            <Checkbox label="Also follow the electricity price" hint="Only while the price of the hour is known. Without one, the weekly schedule counts, or the mode below." checked={price.enabled} onChange={(event) => change('pricePolicy', { enabled: event.target.checked })} />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Which price"><Select value={price.basis} onChange={(event) => change('pricePolicy', { basis: event.target.value })}><option value="variable_retail_including_vat">With tariffs, taxes and VAT</option><option value="spot_only_excluding_retail_additions">The spot price alone</option></Select></Field>
              <Field label="Number of the contract" hint="Under Energy data, Prices."><Input mono value={price.contractRef} onChange={(event) => change('pricePolicy', { contractRef: event.target.value })} /></Field>
              <Field label="Price area" hint="That of the contract, such as DK2."><Input mono value={price.area} onChange={(event) => change('pricePolicy', { area: event.target.value })} /></Field>
              <Field label="Mode without a schedule"><ModeSelect value={price.priceOnlyDefault} placeholder="Choose a mode…" onChange={(mode) => change('pricePolicy', { priceOnlyDefault: mode })} /></Field>
              <Field label="Minutes between two automatic raises"><Input type="number" min="0" max="1440" value={price.minAutomaticUpshiftMinutes ?? 5} onChange={(event) => change('pricePolicy', { minAutomaticUpshiftMinutes: Number(event.target.value) })} /></Field>
            </div>
            <PriceLimit rule={price.expensive} onChange={rule('expensive')} title="When electricity is expensive, limit the mode" label="Upper limit, kr./kWh" hint="The price has to fall this far below the limit before it ends.">
              <Field label="At most"><ModeSelect value={price.expensive.capMode} omitHigh onChange={(capMode) => rule('expensive')({ capMode })} /></Field>
            </PriceLimit>
            <PriceLimit rule={price.cheap} onChange={rule('cheap')} title="When electricity is cheap, use High" label="Lower limit, kr./kWh" hint="The price has to rise this far above the limit before it ends." />
            <p className="text-xs text-gray-400">These limits only choose the power mode. They are no limit on watts and never shut a server down.</p>
          </div>

          <div className="space-y-4 border-t border-gray-800 pt-6">
            <Checkbox label="Let the portal follow these rules by itself" hint="Also needs live control." checked={draft.automationEnabled} onChange={(event) => setDraft((old) => ({ ...old, automationEnabled: event.target.checked }))} />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" kind={unsaved ? 'primary' : 'plain'} busy={busy === 'save'} disabled={!!busy}>Save rules</Button>
              <Button busy={busy === 'draft'} disabled={!!busy} onClick={() => look('draft', () => api.post(`${url}/preview`, policyRequest(draft)), setPreview)}>Preview these rules</Button>
              <Button busy={busy === 'saved'} disabled={!!busy || !saved.version} onClick={() => look('saved', () => api.get(`${url}/preview`), setPreview)}>Preview the saved rules</Button>
            </div>
          </div>
        </form>
      </Panel>
      {preview && <div className="mt-4"><Preview preview={preview} /></div>}
    </Fold>

    <Fold title="Mode changes" onOpen={loadOperations}>
      {!operations ? busy === 'history' && <Loading label="Loading the mode changes…" /> : <Table label="Mode changes" rows={operations} empty={<Empty title="No mode changes yet" />} columns={[
        { key: 'when', title: 'When', render: (item) => localTime(item.occurred_at) },
        { key: 'change', title: 'Change', render: (item) => `${modeLabel(item.prior_mode || 'unknown')} to ${modeLabel(item.target_mode || 'unknown')}` },
        { key: 'why', title: 'Why', render: (item) => capital(reasonText(item.reason)) },
        { key: 'result', title: 'Result', render: (item) => `${outcomeLabel(item.outcome)}${item.error_category ? ` (${item.error_category.replaceAll('_', ' ')})` : ''}` },
        { key: 'who', title: 'By', render: (item) => `${capital(item.actor)}${item.actor_user_id ? ` #${item.actor_user_id}` : ''}` },
        { key: 'price', title: 'kr./kWh', mono: true, align: 'right', render: (item) => (item.price_dkk_per_kwh == null ? '' : quantity(Number(item.price_dkk_per_kwh), 4)) },
      ]}>The last 50 changes.</Table>}
    </Fold>
  </section>;
}
