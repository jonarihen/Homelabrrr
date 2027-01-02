import { useEffect, useState } from 'react';
import api from '../../../api.js';
import { Loading } from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Input, Select } from '../../../components/Field.jsx';
import { Button, Panel, Section } from '../../../components/sections.jsx';
import { useToast } from '../../../contexts/FeedbackContext.jsx';

const MODES = {
  off: ['Off: do not check', 'Nobody is told when a node runs out of memory.'],
  warn: ['Warn: create it anyway', 'The VM is made, and the warning is kept with it.'],
  block: ['Block: refuse the VM', 'No new VM on a node whose memory is given away.'],
};

// What happens when a new VM does not fit. It is measured against the node's physical
// RAM × the overcommit ratio, never against `memory.free`, which sits near zero on a
// healthy node (ARC, page cache, ballooning) and used to make every overcommitted
// homelab node unusable. Storage is deliberately not configurable: `avail` is a real limit.
export default function MemoryCheck() {
  const toast = useToast();
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    api.get('/admin/capacity-settings')
      .then(({ data }) => { if (current) setForm({ memoryMode: data.memoryMode, overcommitRatio: data.overcommitRatio }); })
      .catch((err) => { if (current) setError(err.response?.data?.error || 'The settings could not be loaded. Reload the page to try again.'); });
    return () => { current = false; };
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true); setError('');
    try {
      const { data } = await api.put('/admin/capacity-settings', { memoryMode: form.memoryMode, overcommitRatio: parseFloat(form.overcommitRatio) });
      setForm({ memoryMode: data.memoryMode, overcommitRatio: data.overcommitRatio });
      toast.success('The memory check is saved.');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the memory check. Try again.');
    } finally { setSaving(false); }
  };

  return (
    <Section title="Memory check for new VMs" about="Counts the memory of a node that is promised to its VMs, not what is free right now: on a healthy node that is close to nothing. Disk space is always checked.">
      {!form ? (error ? <ErrorCallout error={error} /> : <Loading label="Loading the memory check…" rows={1} />) : (
        <Panel>
          <form onSubmit={save} className="space-y-4">
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Field label="When the memory is not enough" hint={MODES[form.memoryMode]?.[1]}>
                <Select value={form.memoryMode} onChange={(event) => setForm((old) => ({ ...old, memoryMode: event.target.value }))}>
                  {Object.entries(MODES).map(([mode, [label]]) => <option key={mode} value={mode}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Overcommit ratio" hint="1 gives away what the node has, 1.5 half as much again.">
                <Input mono type="number" min="0.1" step="0.1" value={form.overcommitRatio} onChange={(event) => setForm((old) => ({ ...old, overcommitRatio: event.target.value }))} />
              </Field>
            </div>
            <ErrorCallout error={error} />
            <div className="flex justify-end"><Button type="submit" busy={saving}>Save</Button></div>
          </form>
        </Panel>
      )}
    </Section>
  );
}
