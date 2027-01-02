import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import api from '../../api.js';
import FirewallSelect from '../../components/admin/FirewallSelect.jsx';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import Page from '../../components/Page.jsx';
import { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import Tabs from '../../components/Tabs.jsx';
import When from '../../components/When.jsx';
import { Button, Panel, Rows, Section } from '../../components/sections.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard.js';
import DryRun from './workflows/DryRun.jsx';
import RunLog, { RunStatus } from './workflows/RunLog.jsx';
import StepCard, { defaultParams } from './workflows/StepCard.jsx';

const BASE = '/admin/workflows';
// In the words of the other pages. What is not here comes as the catalog writes it.
const WORDS = {
  vlan_provision: { label: 'New network', when: 'Runs when a network is put on this firewall.', off: 'While it is off, no network can be put on this firewall.' },
  port_forward_create: { label: 'New port forward', when: 'Runs when a port forward is created.', off: 'While it is off, nobody can create a port forward on this firewall.' },
  policy_create: { label: 'New network rule', when: 'Runs when a rule between two networks is created.', off: 'While it is off, nobody can create a network rule on this firewall.' },
};
const UNSAVED = { title: 'Leave without saving?', message: 'This workflow has changes that are not saved yet.', confirmLabel: 'Discard changes', danger: true };

let lastUid = 0;
const withUid = (step) => ({ ...step, uid: `step-${++lastUid}` }); // for React, and never sent

export default function WorkflowsPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { trigger: requested } = useParams();

  const [firewalls, setFirewalls] = useState([]);
  const [selectedFw, setSelectedFw] = useState(null);
  const [catalog, setCatalog] = useState({ actions: [], triggers: [], variables: {} });
  const [workflows, setWorkflows] = useState([]);
  const [workflow, setWorkflow] = useState(null); // { id, trigger, name, enabled, settings, steps }
  const [reloads, setReloads] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [openSteps, setOpenSteps] = useState(new Set());
  const [adding, setAdding] = useState('');
  const [runs, setRuns] = useState([]);
  const [openRun, setOpenRun] = useState(null);
  useUnsavedChangesGuard(dirty, UNSAVED); // another tab of this page is another address, so it asks there too

  const dragFrom = useRef(null);
  const focusedField = useRef(null); // { uid, param }
  const moved = useRef(null); // the button to focus once the step is in its new place

  const actionMap = useMemo(() => Object.fromEntries(catalog.actions.map((a) => [a.action, a])), [catalog]);
  const trigger = requested || catalog.triggers[0]?.trigger;
  const meta = catalog.triggers.find((t) => t.trigger === trigger);
  const words = WORDS[trigger] || { label: meta?.label, when: meta?.description, off: 'While it is off, what it does cannot be done on this firewall.' };
  const variables = catalog.variables?.[trigger] || [];
  const selectedId = workflows.find((w) => w.trigger === trigger)?.id;

  useEffect(() => {
    Promise.all([api.get('/admin/firewalls'), api.get('/workflows/catalog')])
      .then(([fwRes, catRes]) => {
        setFirewalls(fwRes.data);
        setCatalog(catRes.data);
        if (fwRes.data.length > 0) setSelectedFw(fwRes.data[0].id);
      })
      .catch((e) => setError(e.response?.data?.error || 'The workflows could not be loaded. Reload the page to try again.'))
      .finally(() => setLoading(false));
  }, []);

  const loadWorkflows = useCallback(() => api.get('/workflows', { params: { firewallId: selectedFw } }).then((r) => setWorkflows(r.data)), [selectedFw]);
  useEffect(() => {
    if (!selectedFw) return;
    setWorkflows([]);
    loadWorkflows().catch((e) => setError(e.response?.data?.error || 'The workflows of this firewall could not be loaded. Reload the page to try again.'));
  }, [selectedFw, loadWorkflows]);

  // The chosen workflow with its steps, and its last runs.
  useEffect(() => {
    setWorkflow(null); setRuns([]); setOpenSteps(new Set()); setDirty(false);
    if (!selectedId) return undefined;
    let current = true;
    api.get(`/workflows/${selectedId}`)
      .then(({ data }) => { if (current) { setWorkflow({ ...data, steps: (data.steps || []).map(withUid) }); setError(''); } })
      .catch((e) => { if (current) setError(e.response?.data?.error || 'The workflow could not be loaded. Reload the page to try again.'); });
    api.get('/workflows/runs', { params: { firewallId: selectedFw, trigger, limit: 25 } }).then(({ data }) => { if (current) setRuns(data); }).catch(() => {});
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the id says which firewall and trigger
  }, [selectedId, reloads]);

  const change = (values) => { setWorkflow((w) => ({ ...w, ...values })); setDirty(true); };
  const steps = workflow?.steps || [];
  const updateStep = (next) => change({ steps: steps.map((s) => (s.uid === next.uid ? next : s)) });
  const placeStep = (from, to) => {
    if (from === to || to < 0 || to >= steps.length) return;
    const copy = [...steps];
    const [step] = copy.splice(from, 1);
    copy.splice(to, 0, step);
    change({ steps: copy });
  };
  const moveStep = (i, dir) => { moved.current = { uid: steps[i].uid, dir }; placeStep(i, i + dir); };
  useEffect(() => {
    if (!moved.current) return;
    const { uid, dir } = moved.current;
    moved.current = null;
    const [same, other] = [`${uid}-up`, `${uid}-down`].sort((a) => (a.endsWith(dir < 0 ? 'up' : 'down') ? -1 : 1)).map((id) => document.getElementById(id));
    (same?.disabled ? other : same)?.focus(); // at the end there is only the way back
  }, [workflow?.steps]);
  const addStep = () => {
    const def = actionMap[adding];
    if (!def) return;
    const step = withUid({ step_key: `${adding}_${steps.length + 1}`, action: adding, label: def.label || '', params: defaultParams(def), condition: '', enabled: 1, continue_on_error: 0 });
    change({ steps: [...steps, step] });
    setOpenSteps((old) => new Set(old).add(step.uid));
    setAdding('');
  };
  const toggleStep = (uid) => setOpenSteps((old) => { const next = new Set(old); if (!next.delete(uid)) next.add(uid); return next; });
  const drag = {
    start: (e, i) => { dragFrom.current = i; e.dataTransfer.effectAllowed = 'move'; },
    over: (e) => { if (dragFrom.current !== null) e.preventDefault(); },
    drop: (e, i) => { if (dragFrom.current === null) return; e.preventDefault(); placeStep(dragFrom.current, i); dragFrom.current = null; },
  };

  const insertVariable = (token) => {
    const field = focusedField.current;
    const step = field && openSteps.has(field.uid) && steps.find((s) => s.uid === field.uid);
    if (!step) {
      navigator.clipboard?.writeText(token);
      toast.info(`Copied ${token}. Choose a field of an open step first, and it goes straight there.`);
      return;
    }
    if (field.param === '__condition') { updateStep({ ...step, condition: token }); return; }
    const old = step.params?.[field.param];
    updateStep({ ...step, params: { ...step.params, [field.param]: typeof old === 'string' && old ? `${old}${token}` : token } });
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/workflows/${workflow.id}`, { name: workflow.name, enabled: workflow.enabled ? 1 : 0, settings: workflow.settings || {} });
      await api.put(`/workflows/${workflow.id}/steps`, { steps: steps.map(({ uid, ...step }) => step) });
      setWorkflow((w) => ({ ...w, is_default: false }));
      setDirty(false);
      toast.success('Saved. The next run uses these steps.');
      await loadWorkflows().catch(() => {});
    } catch (err) {
      toast.error(err.response?.data?.error || 'The workflow could not be saved. Try again.');
    } finally { setSaving(false); }
  };

  const reset = async () => {
    if (!await confirm({ title: 'Go back to the built-in steps?', message: `Your own steps, settings and name for “${words.label}” on this firewall are lost.`, confirmLabel: 'Reset workflow', danger: true })) return;
    try {
      await api.post(`/workflows/${workflow.id}/reset`);
      toast.success('The workflow has its built-in steps again.');
      await loadWorkflows().catch(() => {});
      setReloads((n) => n + 1);
    } catch (err) { toast.error(err.response?.data?.error || 'The workflow could not be reset. Try again.'); }
  };

  const chooseFirewall = async (id) => { if (!dirty || await confirm(UNSAVED)) setSelectedFw(id); };
  const viewRun = async ({ id }) => {
    try { setOpenRun((await api.get(`/workflows/runs/${id}`)).data); } catch { toast.error('The log of this run could not be loaded. Try again.'); }
  };

  if (requested && !loading && !error && !meta) return <Navigate to={BASE} replace />;
  const firstOctet = workflow?.settings?.subnet?.firstOctet;

  return (
    <Page
      title="Workflows" about="The steps the portal takes on a firewall, one after the other. The built-in ones suit most labs."
      actions={<>
        <FirewallSelect firewalls={firewalls} value={selectedFw} onChange={chooseFirewall} />
        {workflow && <Button onClick={reset}>Reset to built-in</Button>}
      </>}
      tabs={firewalls.length > 0 && catalog.triggers.length > 0 && <Tabs label="Workflows" items={catalog.triggers.map((t, i) => ({
        to: i === 0 ? BASE : `${BASE}/${t.trigger}`, end: i === 0,
        label: `${WORDS[t.trigger]?.label || t.label}${workflows.some((w) => w.trigger === t.trigger && !w.enabled) ? ', off' : ''}`,
      }))} />}
    >
      <ErrorCallout error={error} />
      {firewalls.length === 0 && !loading && !error && (
        <Empty title="No firewall yet" action={<Button to="/admin/firewalls">Go to Firewalls</Button>}>Each firewall has workflows of its own. Add one first.</Empty>
      )}
      {(loading || (firewalls.length > 0 && !workflow && !error)) && <Loading label="Loading the workflow…" rows={6} />}

      {workflow && <>
        <Section title="Settings" about={words.when} actions={<Tag>{workflow.is_default ? 'built-in steps' : 'changed steps'}</Tag>}>
          <Panel>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name"><Input value={workflow.name} onChange={(e) => change({ name: e.target.value })} /></Field>
              {trigger === 'vlan_provision' && (
                <Field label="First number of the addresses" hint={<>Tag 1126 gets <span className="font-mono">{firstOctet ?? 10}.11.26.0/24</span>. Empty means 10.</>}>
                  <Input
                    mono type="number" min="0" max="255" placeholder="10" value={firstOctet ?? ''}
                    onChange={(e) => change({ settings: { ...workflow.settings, subnet: { ...(workflow.settings?.subnet || {}), firstOctet: e.target.value === '' ? undefined : parseInt(e.target.value, 10) } } })}
                  />
                </Field>
              )}
              <Checkbox className="sm:col-span-2" label="Enabled" hint={words.off} checked={!!workflow.enabled} onChange={(e) => change({ enabled: e.target.checked ? 1 : 0 })} />
            </div>
          </Panel>
        </Section>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <Section title="Steps" about="If one fails, the run stops and what it has made so far is removed again.">
            <Rows>
              {steps.map((step, i) => (
                <StepCard
                  key={step.uid} step={step} index={i} count={steps.length} actions={catalog.actions} actionDef={actionMap[step.action]}
                  open={openSteps.has(step.uid)} onToggle={() => toggleStep(step.uid)} onChange={updateStep} onMove={moveStep} onRemove={(at) => change({ steps: steps.filter((_, n) => n !== at) })}
                  drag={drag} onFocusField={(uid, param) => { focusedField.current = { uid, param }; }}
                />
              ))}
              {steps.length === 0 && <p className="px-4 py-6 text-center text-[13px] text-gray-400">No steps, so this workflow does nothing. Add one below.</p>}
              <form className="flex flex-wrap items-end gap-2 px-4 py-3" onSubmit={(e) => { e.preventDefault(); addStep(); }}>
                <Field label="Add a step at the end" className="min-w-0 flex-1 basis-52">
                  <Select required value={adding} onChange={(e) => setAdding(e.target.value)}>
                    <option value="" disabled>Choose what it does…</option>
                    {catalog.actions.map((a) => <option key={a.action} value={a.action}>{a.label}</option>)}
                  </Select>
                </Field>
                <Button type="submit">Add step</Button>
              </form>
            </Rows>
          </Section>

          <div className="lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto">
            <Section title="Placeholders" about={variables.length ? 'Each stands for a value of the run. Open a step, choose a field, then press one to put it there.' : 'This workflow has none.'}>
              {variables.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {variables.map((v) => <Button key={v} size="small" onClick={() => insertVariable(v)} className="break-all font-mono text-xs!">{v}</Button>)}
                </div>
              )}
            </Section>
          </div>
        </div>

        <DryRun key={workflow.id} workflow={workflow} dirty={dirty} />

        <Section title="Recent runs">
          <Table
            label="Recent runs" rows={runs} empty={<Empty title="No runs yet">Each run is listed here, with what it did on the firewall.</Empty>}
            columns={[
              { key: 'subject', title: 'For', render: (r) => r.subject_label || r.subject_id || r.subject_type },
              { key: 'status', title: 'Result', render: (r) => <RunStatus status={r.status} /> },
              { key: 'at', title: 'When', render: (r) => <When at={r.created_at} never="" /> },
            ]}
            actions={(r) => <Button size="small" onClick={() => viewRun(r)} aria-label={`Show what the run for ${r.subject_label || r.subject_type} did`}>Show</Button>}
          />
        </Section>

        {dirty && (
          <div role="region" aria-label="Unsaved changes" className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-gray-700 bg-gray-900 px-4 py-3 sm:mx-0 sm:border">
            <p className="text-sm text-gray-100">Your changes are not saved yet.</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setReloads((n) => n + 1)} disabled={saving}>Discard</Button>
              <Button kind="primary" onClick={save} busy={saving}>Save changes</Button>
            </div>
          </div>
        )}
      </>}

      {openRun && <RunLog run={openRun} onClose={() => setOpenRun(null)} />}
    </Page>
  );
}
