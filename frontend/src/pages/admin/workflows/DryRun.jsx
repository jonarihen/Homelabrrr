import { useState } from 'react';
import api from '../../../api.js';
import Callout from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../../components/Field.jsx';
import Status from '../../../components/Status.jsx';
import { Button, Panel, Rows, Section } from '../../../components/sections.jsx';

/** The calls to the firewall that a step makes, or would make. */
export function CallList({ calls }) {
  if (!calls || calls.length === 0) return null;
  return (
    <ul className="mt-2 space-y-2">
      {calls.map((c, i) => (
        <li key={i} className="border border-gray-800 bg-gray-950 px-3 py-2 font-mono text-xs text-gray-400">
          <p className="break-all"><span className="text-gray-100">{c.method} /api/v2/{c.path}</span>{c.scope && ` in ${c.scope}`}</p>
          {c.summary && <p className="mt-0.5 font-sans">{c.summary}</p>}
          {c.body && <pre className="mt-1 whitespace-pre-wrap break-all">{JSON.stringify(c.body)}</pre>}
        </li>
      ))}
    </ul>
  );
}

// [key, label, example]: a field, a choice or a box to tick.
const INPUTS = {
  vlan_provision: [
    ['tag', 'Tag', '1126', { type: 'number' }], ['name', 'Name', 'lab-net'],
    ['allowInternet', 'May reach the internet', true], ['enableDhcp', 'Gives out addresses (DHCP)', true],
  ],
  port_forward_create: [
    ['name', 'Name', 'web-http'], ['protocol', 'Protocol', ['tcp', 'udp']], ['externalPort', 'Port from outside', '8080', { type: 'number' }],
    ['internalIp', 'Address of the VM', '10.11.26.50'], ['internalPort', 'Port in the VM', '80', { type: 'number' }], ['vlanInterface', 'Interface of the network', 'vlan1126'],
  ],
  policy_create: [
    ['srcInterface', 'Interface it comes from', 'vlan1126'], ['dstInterface', 'Interface it goes to', 'vlan1127'], ['bidirectional', 'Both ways', false],
  ],
};

/** What the saved workflow would do, without doing it. */
export default function DryRun({ workflow, dirty }) {
  const [inputs, setInputs] = useState({});
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const set = (key, value) => setInputs((old) => ({ ...old, [key]: value }));

  const run = async () => {
    setRunning(true); setError('');
    try {
      setResult((await api.post(`/workflows/${workflow.id}/dry-run`, { inputs })).data);
    } catch (err) {
      setError(err.response?.data?.error || 'The preview could not be made. Try again.');
    } finally { setRunning(false); }
  };

  return (
    <Section title="Preview" about="Shows every call to the firewall for an example, without changing anything there. Fields that stay empty get a value of their own.">
      <Panel>
        <form onSubmit={(e) => { e.preventDefault(); run(); }} className="space-y-4">
          {dirty && <Callout tone="warning">The preview uses the saved steps. Save your changes first to see them in it.</Callout>}
          <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(INPUTS[workflow.trigger] || []).map(([key, label, example, props]) => (typeof example === 'boolean'
              ? <Checkbox key={key} className="min-h-9 items-center" label={label} checked={inputs[key] ?? example} onChange={(e) => set(key, e.target.checked)} />
              : (
                <Field key={key} label={label}>
                  {Array.isArray(example)
                    ? <Select mono value={inputs[key] || example[0]} onChange={(e) => set(key, e.target.value)}>{example.map((o) => <option key={o} value={o}>{o}</option>)}</Select>
                    : <Input mono {...props} value={inputs[key] ?? ''} onChange={(e) => set(key, e.target.value)} placeholder={example} />}
                </Field>
              )))}
          </div>
          <Button type="submit" busy={running}>Preview calls</Button>
          <ErrorCallout error={error} />
        </form>
      </Panel>
      {result && (
        <Rows>
          {result.preview.map((item) => (
            <div key={item.position} className="px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <p className="text-sm text-gray-100">{item.label}</p>
                <Status tone={item.error ? 'danger' : item.skipped ? 'off' : 'ok'}>{item.error ? 'Would fail' : item.skipped ? 'Left out' : 'Would run'}</Status>
              </div>
              {item.skipped && <p className="mt-0.5 break-words text-xs text-gray-400">{item.skipped === 'disabled' ? 'It is switched off.' : item.skipped}</p>}
              {item.error && <p className="mt-0.5 break-words text-xs text-red-400">{item.error}</p>}
              <CallList calls={item.calls} />
            </div>
          ))}
        </Rows>
      )}
    </Section>
  );
}
