import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import { Input } from '../../components/Field.jsx';
import Fold from '../../components/Fold.jsx';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import When from '../../components/When.jsx';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { codeText } from '../../utils/energyErrors.js';
import { capital } from '../../utils/energyView.js';
import { money, toAmount } from '../../utils/payments.js';

const CHECKS = { credentials: 'Client ID and secret', webhook: 'Webhook', monthly_plan: 'Monthly plan' };

// Explicit setup actions: a read-only connection test and idempotent creation
// of the product, monthly plan and webhook registration. Created IDs are only
// copied into the form; saving them is a separate, versioned step.
export default function PayPalSetupPanel({ environment, act, busy, refreshKey, onUseId }) {
  const confirm = useConfirm();
  const [checks, setChecks] = useState(null);
  const [created, setCreated] = useState({});
  const [planAmount, setPlanAmount] = useState('50');
  // null = still loading; each list settles on its own so one slow endpoint cannot hide the other.
  const [history, setHistory] = useState(null);
  const [plans, setPlans] = useState(null);
  const load = useCallback(() => {
    api.get('/payments/admin/config/history', { params: { environment } }).then(({ data }) => setHistory(data.items), () => setHistory([]));
    api.get('/payments/admin/monthly-plans', { params: { environment } }).then(({ data }) => setPlans(data.items), () => setPlans([]));
  }, [environment]);
  useEffect(() => { load(); }, [load, refreshKey]);
  const amount = toAmount(planAmount);
  const test = () => act('test', () => api.post('/payments/admin/test-connection', { environment }), { done: 'The connection is tested.', then: ({ data }) => setChecks(data.checks) });
  const provision = (kind, done) => act(`setup-${kind}`, () => api.post(`/payments/admin/setup/${kind}`, { environment, ...(kind === 'plan' ? { amount } : {}) }), { done, then: ({ data }) => setCreated((old) => ({ ...old, [kind]: data })) });
  const offer = (plan) => act('offer-plan', () => api.post('/payments/admin/monthly-plans', { environment, planId: plan.providerId, amount: (plan.amountOre / 100).toFixed(2) }), { done: 'Members can choose this amount now.' });
  const retire = async (plan) => {
    if (!await confirm({ title: `Stop offering ${money(plan.amountOre)} a month?`, message: 'Nobody can start with this amount any more. Subscriptions that are running go on until they are cancelled.', confirmLabel: 'Stop offering', danger: true })) return;
    act('retire-plan', () => api.post(`/payments/admin/monthly-plans/${plan.id}/deactivate`, { environment }), { done: 'This amount is not offered any more.' });
  };
  // What was created, or was there before, and what to do with it next.
  const result = (kind, action) => created[kind] && <span className="mt-1 flex flex-wrap items-center gap-2">
    <span className="break-all font-mono text-gray-100">{created[kind].providerId}</span>{created[kind].created ? 'Created.' : 'It was there already.'}{action}
  </span>;
  const step = (kind, label, done, disabled = false) => <Button size="small" busy={busy === `setup-${kind}`} disabled={!!busy || disabled} onClick={() => provision(kind, done)}>{label}</Button>;
  return <>
    <Section title="Set up at PayPal" about="Nothing here charges anyone, and every step can be repeated.">
      <Rows>
        <Row title="Connection" about="Tries the saved account. Changes nothing."><Button size="small" busy={busy === 'test'} disabled={!!busy} onClick={test}>Test connection</Button></Row>
        <Row title="Webhook" about={<>Lets PayPal tell the portal about payments. Save its ID with the account afterwards.{result('webhook', <Button size="small" onClick={() => onUseId('webhookId', created.webhook.providerId)}>Use this ID</Button>)}</>}>{step('webhook', 'Register webhook', 'The webhook is registered.')}</Row>
        <Row title="Product" about={<>What the monthly plans belong to.{result('product')}</>}>{step('product', 'Create product', 'The product is there.')}</Row>
        <Row title="Monthly plan" about={<>One for each amount members can choose.{result('plan', <Button size="small" disabled={!!busy} onClick={() => offer(created.plan)}>Offer {money(created.plan?.amountOre)}</Button>)}</>}>
          <label className="flex items-center gap-2 text-xs text-gray-400">Kroner a month <Input className="w-24" mono inputMode="decimal" aria-invalid={amount === null || undefined} value={planAmount} onChange={(event) => setPlanAmount(event.target.value)} /></label>
          {step('plan', 'Create plan', 'The plan is there.', amount === null)}
        </Row>
      </Rows>
      {checks && <Callout tone={checks.every((item) => item.ok) ? 'ok' : 'danger'} title={checks.every((item) => item.ok) ? 'The connection works' : 'The connection does not work yet'}>
        <ul aria-label="Connection test results" className="space-y-1">{checks.map((item) => <li key={item.name}><Status tone={item.ok ? 'ok' : 'danger'}>{CHECKS[item.name] || capital(item.name.replaceAll('_', ' '))}: {item.ok ? 'fine' : codeText(item.code || 'CHECK_FAILED')}</Status></li>)}</ul>
      </Callout>}
    </Section>
    <Section title="Monthly amounts" about="The amounts members can choose, besides the one saved with the account.">
      {!plans ? <Loading label="Loading the monthly amounts…" /> : <Table label="Monthly amounts" rows={plans} empty={<Empty title="Only the one saved with the account" />} columns={[
        { key: 'amount', title: 'A month', render: (plan) => money(plan.amountOre) },
        { key: 'planId', title: 'Plan ID', mono: true },
        { key: 'state', title: 'Status', render: (plan) => <Status tone={plan.active ? 'ok' : 'off'}>{plan.active ? 'Offered' : 'Not offered'}</Status> },
      ]} actions={(plan) => plan.active && <Button size="small" kind="danger" disabled={!!busy} onClick={() => retire(plan)}>Stop offering</Button>} />}
    </Section>
    <Fold title="Changes to the account" count={history?.length || undefined}>
      {!history ? <Loading label="Loading the changes…" /> : <Table label="Changes to the account" rows={history} rowKey={(item) => `${item.configVersion}-${item.action}-${item.createdAt}`} empty={<Empty title="No changes yet" />} columns={[
        { key: 'version', title: 'Version', render: (item) => `${item.configVersion}` },
        { key: 'action', title: 'Change', render: (item) => `${capital(item.action.replaceAll('_', ' '))}${item.secretChanged ? ', new secret' : ''}` },
        { key: 'when', title: 'When', render: (item) => <When at={item.createdAt} /> },
        { key: 'merchantId', title: 'Merchant', mono: true },
        { key: 'webhookId', title: 'Webhook', mono: true },
        { key: 'monthlyPlanId', title: 'Plan', mono: true },
        { key: 'enabled', title: 'PayPal', render: (item) => <Status tone={item.enabled ? 'ok' : 'off'}>{item.enabled ? 'On' : 'Off'}</Status> },
      ]} />}
    </Fold>
  </>;
}
