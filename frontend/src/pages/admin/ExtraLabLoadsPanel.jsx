import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input } from '../../components/Field.jsx';
import FormDialog from '../../components/FormDialog.jsx';
import { Button, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import useIdentityCheck from '../../hooks/useIdentityCheck.jsx';
import { validity } from '../../utils/electricity.js';
import { failureText } from '../../utils/energyErrors.js';
import { boundary, fromZoneInput, quantity } from '../../utils/energyView.js';

const URL = '/admin/electricity-pricing/extra-loads';
const EMPTY = { sourceKey: '', label: '', estimatedWatts: '', validFrom: '', validTo: '', provenance: '',
  sourceScope: 'incremental_excluding_servers', excludesServerEnergy: false };

// Switches, a UPS and the like: what the lab draws outside the measured servers.
export default function ExtraLabLoadsPanel() {
  const toast = useToast();
  const { run, busy, dialog } = useIdentityCheck();
  const [loads, setLoads] = useState(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState(null); // while the dialog is open
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(URL).then(({ data }) => { setLoads(data); setFailed(false); }, () => setFailed(true)), []);
  useEffect(() => { load(); }, [load]);
  const text = (key) => ({ value: form[key], onChange: (event) => setForm((old) => ({ ...old, [key]: event.target.value })) });
  const save = () => {
    setError('');
    run('save', () => api.post(URL, { ...form, validFrom: fromZoneInput(form.validFrom), validTo: fromZoneInput(form.validTo) }), {
      done: async () => { setForm(null); toast.success('Saved. Calculate a month again if it is already finalized and this changes it.'); await load(); },
      failed: (err) => setError(failureText(err, 'The load could not be saved.')),
    });
  };
  return <>
    {form && <FormDialog title="Add an extra load" size="lg" submit="Save load" busy={!!busy} disabled={!form.excludesServerEnergy} error={error} onClose={() => setForm(null)} onSubmit={save}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><Input required placeholder="Rack switch" {...text('label')} /></Field>
        <Field label="Key" hint="Small letters, digits, - and _. Use the same one when the estimate changes later."><Input required mono pattern="[a-z0-9][a-z0-9_\-]{2,63}" placeholder="switch-rack-1" {...text('sourceKey')} /></Field>
        <Field label="Watts, all the time"><Input required mono inputMode="decimal" placeholder="35" {...text('estimatedWatts')} /></Field>
        <Field label="How you know" hint="Such as a reading at the plug."><Input required {...text('provenance')} /></Field>
        <Field label="From" hint="Danish time."><Input required type="datetime-local" {...text('validFrom')} /></Field>
        <Field label="Until"><Input required type="datetime-local" {...text('validTo')} /></Field>
      </div>
      <Checkbox required label="These watts are not part of what the servers measure, and not a reading of the household meter." checked={form.excludesServerEnergy} onChange={(event) => setForm((old) => ({ ...old, excludesServerEnergy: event.target.checked }))} />
    </FormDialog>}
    <Section title="Extra loads" about="A switch, a UPS and the like, which no server measures. Never add the household meter here, or a reading that already includes the servers."
      actions={<Button kind="primary" onClick={() => { setError(''); setForm(EMPTY); }}>Add load</Button>}>
      {failed && <ErrorCallout error="The extra loads could not be loaded. Try again later." />}
      {!loads ? !failed && <Loading label="Loading the extra loads…" /> : <Table label="Extra loads" rows={loads} empty={<Empty title="No extra loads">The cost of the lab counts the measured servers only.</Empty>} columns={[
        { key: 'label', title: 'Name' },
        { key: 'source_key', title: 'Key', mono: true },
        { key: 'watts', title: 'Estimate', mono: true, align: 'right', render: (item) => `${quantity(Number(item.estimated_watts), 3)} W` },
        { key: 'from', title: 'From', render: (item) => boundary(item.valid_from) },
        { key: 'until', title: 'Until', render: (item) => boundary(item.valid_to) },
        { key: 'state', title: 'Status', className: 'whitespace-nowrap', render: (item) => { const [tone, word] = validity(item); return <Status tone={tone}>{word}</Status>; } },
      ]} />}
    </Section>
    {dialog}
  </>;
}
