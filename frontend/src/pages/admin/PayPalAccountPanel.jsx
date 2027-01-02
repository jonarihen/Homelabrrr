import { useState } from 'react';
import api from '../../api.js';
import { Loading } from '../../components/Callout.jsx';
import Field, { Input } from '../../components/Field.jsx';
import FormDialog from '../../components/FormDialog.jsx';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import { Segmented } from '../../components/Tabs.jsx';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { toAmount } from '../../utils/payments.js';
import PayPalOperationsPanel from './PayPalOperationsPanel.jsx';
import PayPalSetupPanel from './PayPalSetupPanel.jsx';

const NAMES = { live: 'live', sandbox: 'test' };
// Everything that is stored but the secret, so that changing one thing does not clear the others.
const formOf = (config) => ({ clientId: config?.clientId || '', clientSecret: '', merchantId: config?.merchantId || '', webhookId: config?.webhookId || '',
  monthlyPlanId: config?.monthlyPlanId || '', monthlyAmount: config?.monthlyAmountOre ? (config.monthlyAmountOre / 100).toFixed(2) : '' });

function AccountDialog({ environment, form: initial, config, save, ...dialog }) {
  const [form, setForm] = useState(initial);
  const text = (key) => ({ autoComplete: 'off', value: form[key], onChange: (event) => setForm((old) => ({ ...old, [key]: event.target.value })) });
  return <FormDialog {...dialog} title={`PayPal ${NAMES[environment]} account`} size="lg" submit="Save account" onSubmit={() => save({ ...form, webhookId: form.webhookId || null, monthlyPlanId: form.monthlyPlanId || null, monthlyAmount: toAmount(form.monthlyAmount) ?? (form.monthlyAmount || null) })}>
    <p className="text-[13px] text-gray-400">Saving turns PayPal off for members until you turn it on again.</p>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Client ID"><Input required mono {...text('clientId')} /></Field>
      <Field label="Client secret" hint={config?.secretStored ? 'Leave it empty to keep the saved one, as long as the client ID stays the same.' : 'Stored encrypted and never shown again.'}><Input required={!config?.secretStored} mono type="password" {...text('clientSecret')} autoComplete="off" /></Field>
      <Field label="Merchant ID"><Input required mono {...text('merchantId')} /></Field>
      <Field label="Webhook ID" optional hint="Members can pay only once it is saved."><Input mono {...text('webhookId')} /></Field>
      <Field label="Monthly plan ID" optional><Input mono {...text('monthlyPlanId')} /></Field>
      <Field label="Monthly amount in kroner" optional hint="Has to be that of the plan."><Input mono inputMode="decimal" {...text('monthlyAmount')} /></Field>
    </div>
  </FormDialog>;
}

// One PayPal account at a time: the live one, or the one for testing that members never see.
export default function PayPalAccountPanel({ configs, memberName, act, busy, refreshKey }) {
  const confirm = useConfirm();
  const [chosen, setChosen] = useState('');
  const [form, setForm] = useState(null); // while the dialog is open
  const [error, setError] = useState('');
  if (configs === undefined) return <Loading label="Loading the PayPal account…" rows={4} />;
  const find = (name) => (configs || []).find((item) => item.environment === name);
  const environment = chosen || (find('live')?.configured || !find('sandbox') ? 'live' : 'sandbox');
  const config = find(environment);
  const edit = (patch) => { setError(''); setForm({ ...formOf(config), ...patch }); };
  const save = (body) => {
    setError('');
    act('save', () => api.post('/payments/admin/config', { environment, ...body, expectedVersion: config?.configVersion ?? null }), { done: 'Account saved.', then: () => setForm(null), failed: setError });
  };
  const toggle = async () => {
    const enabled = !config?.enabled;
    if (enabled && environment === 'live' && !await confirm({ title: 'Turn on PayPal?', message: 'Members can then pay with real money.', confirmLabel: 'Turn on PayPal' })) return;
    act('toggle', () => api.post('/payments/admin/enabled', { environment, enabled, confirmLive: environment === 'live' && enabled, expectedVersion: config?.configVersion }), { done: enabled ? 'PayPal is on.' : 'PayPal is off.' });
  };
  const shared = { environment, act, busy, refreshKey, memberName };
  return <>
    <Section title="Account" about={environment === 'live' ? 'Real money. This is what members use.' : 'PayPal’s sandbox, for trying things out. Members never see it, and it never counts.'}
      actions={<Segmented label="PayPal account" value={environment} onChange={setChosen} options={[{ value: 'live', label: 'Live' }, { value: 'sandbox', label: 'Test' }]} />}>
      <Rows>
        <Row title="Connection" about={config?.merchantId ? <>Merchant <span className="font-mono">{config.merchantId}</span>, webhook {config.webhookId ? <span className="font-mono">{config.webhookId}</span> : 'missing'}, version {config.configVersion}</> : 'Needs the client ID, the secret and the merchant ID of a PayPal REST app.'}>
          <Status tone={config?.configured ? 'ok' : 'off'}>{config?.configured ? 'Set up' : 'Not set up'}</Status>
          <Button size="small" kind={config ? 'plain' : 'primary'} disabled={!!busy} onClick={() => edit({})}>{config ? 'Change' : 'Set up'}</Button>
        </Row>
        <Row title={environment === 'live' ? 'Offered to members' : 'Test payments'} about="Turning it off never ends a subscription that is running.">
          <Status tone={config?.enabled ? 'ok' : 'off'}>{config?.enabled ? 'On' : 'Off'}</Status>
          <Button size="small" busy={busy === 'toggle'} disabled={!!busy || !config?.configured} onClick={toggle}>{config?.enabled ? 'Turn off' : 'Turn on'}</Button>
        </Row>
      </Rows>
    </Section>
    <PayPalOperationsPanel key={`operations-${environment}`} {...shared} configured={!!config?.configured} />
    <PayPalSetupPanel key={`setup-${environment}`} {...shared} onUseId={(field, value) => edit({ [field]: value })} />
    {form && <AccountDialog environment={environment} form={form} config={config} busy={busy === 'save'} error={error} save={save} onClose={() => setForm(null)} />}
  </>;
}
