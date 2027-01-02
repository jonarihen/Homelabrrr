import { PROVISION_TERMINAL, PROVISION_FAILED } from '../utils/provisionStatus';
import { useState, useEffect, useId } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout.jsx';
import PrereqCallout from '../components/PrereqCallout.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import AskButton from '../components/requests/AskButton.jsx';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import api from '../api.js';
import { displayNode, routeNode } from '../utils/nodeRef.js';
import { toPveVmName } from '../utils/vmName.js';
import { isUsableKey, unusableKeyReason, cloudInitLoginMissing, imageDefaultUser, NO_LOGIN_MESSAGE, NO_PUBLIC_KEY_LABEL } from '../utils/cloudInitCredentials.js';
import { normalizeApiError } from '../utils/apiError.js';

const inputCls = 'w-full bg-gray-800 border border-gray-700/50 rounded-xl px-4 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20 transition-all';
const tabCls = (active) => `px-4 py-2 text-sm font-medium rounded-lg transition-all ${active ? 'bg-blue-600 text-gray-950 shadow-sm' : 'text-gray-400 hover:text-white hover:bg-gray-800'}`;

// Live preview of the name Proxmox will actually get. Every provisioning route
// sanitizes the typed name to a DNS label (lowercase, hyphenated, 63 chars max,
// no leading/trailing hyphen) before it reaches the API, so "My Test VM" quietly
// becomes "my-test-vm". Showing the result under the input keeps that from being
// a surprise — and flags a name that sanitizes to nothing before submit, which
// the backend answers with a 400. utils/vmName.js mirrors backend/src/utils/vmName.js.
function VmNamePreview({ value }) {
  const typed = String(value || '');
  if (!typed.trim()) {
    return <p className="text-xs text-gray-400 mt-1">Lowercased and hyphenated for Proxmox (e.g. "My Web" → my-web).</p>;
  }
  const safe = toPveVmName(typed);
  if (!safe) {
    return <p className="text-xs text-amber-400 mt-1">Name must contain letters or digits.</p>;
  }
  return (
    <p className="text-xs text-gray-500 mt-1">
      Will be created as <span className="font-mono text-cyan-400">{safe}</span>
    </p>
  );
}

// Usage-vs-quota meters; renders nothing when the user has no limits set
function QuotaBanner({ quota }) {
  if (!quota?.limits) return null;
  const rows = [
    { label: 'CPU', used: quota.usage.cores, limit: quota.limits.maxCores, unit: 'cores' },
    { label: 'Memory', used: quota.usage.memoryGb, limit: quota.limits.maxMemoryGb, unit: 'GB' },
    { label: 'Storage', used: quota.usage.diskGb, limit: quota.limits.maxStorageGb, unit: 'GB' },
  ].filter(r => r.limit != null);
  if (rows.length === 0) return null;

  return (
    <div className="bg-gray-900 border border-gray-800 rounded-2xl px-5 py-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-gray-100">Your limits</p>
        <AskButton kind="quota">Ask for a higher limit</AskButton>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {rows.map(row => {
          const pct = Math.min(100, Math.round((row.used / row.limit) * 100));
          const barColor = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-blue-500';
          return (
            <div key={row.label}>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-gray-400">{row.label}</span>
                <span className={pct >= 100 ? 'text-red-400' : 'text-gray-500'}>
                  {row.used} / {row.limit} {row.unit}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-gray-800 overflow-hidden">
                <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// What happens to a VM nobody renews, before there is one. Every new VM gets the
// same lease (backend: utils/leases.ts); 0 days means that it has no end.
function LeaseNote({ lease }) {
  if (!lease?.defaultDays) return null;
  const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const until = new Date(Date.now() + lease.defaultDays * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="border border-gray-800 bg-gray-950/60 p-3 text-xs text-gray-400">
      <p className="text-sm text-gray-100">Lease: {days(lease.defaultDays)}, until {until}</p>
      <p className="mt-1">
        Renewing it on the VM's page starts the {days(lease.defaultDays)} again, as often as you like. When the lease ends, the VM is shut down, not deleted: renew it, and you can start it again.
        {' '}{lease.graceDays ? `Another ${days(lease.graceDays)} later, an administrator may remove it.` : 'An administrator may then remove it.'}
      </p>
    </div>
  );
}

export default function ProvisionPage() {
  useDocumentTitle('New VM');
  const { user } = useAuth();
  const canProvision = user?.isAdmin || user?.canProvision;
  const canCreate = user?.isAdmin || user?.canCreateVms;

  // Tabs available to this user, in display order. Cloud Image is the primary
  // provisioning path; template cloning and from-scratch stay available.
  const tabs = [];
  if (canProvision) tabs.push('image');
  if (canProvision) tabs.push('template');
  if (canCreate) tabs.push('create');

  const [tab, setTab] = useState(() => tabs[0] || 'image');
  // Active deployment job — while set, the page shows the progress stepper.
  const [deploying, setDeploying] = useState(null);
  // Own quota + allocated usage (null until loaded; hidden when no limits set)
  const [quota, setQuota] = useState(null);

  useEffect(() => {
    if (!canProvision && !canCreate) return;
    api.get('/provision/quota').then(r => setQuota(r.data)).catch(() => {});
  }, [canProvision, canCreate]);

  if (!canProvision && !canCreate) {
    return (
      <Layout>
        <div className="p-6 lg:p-8 max-w-3xl mx-auto">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-8 text-center">
            <p className="text-white font-semibold">Provisioning access required</p>
            <p className="text-sm text-gray-500 mt-2">
              An administrator has to allow your account to create VMs.
            </p>
            <div className="mt-4"><AskButton kind="right" wanted={{ right: 'can_provision' }} buttonKind="primary">Ask to create VMs</AskButton></div>
          </div>
        </div>
      </Layout>
    );
  }

  const showTabs = tabs.length > 1;
  const tabLabels = { image: 'Cloud Image', template: 'Clone Template', create: 'From Scratch' };

  return (
    <Layout>
      <div className="p-6 lg:p-8 max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="aaris-display text-xl text-gray-100">Create Virtual Machine</h1>
          <p className="text-sm text-gray-500 mt-1">
            Deploy directly from a cloud image, clone a template, or build a VM from scratch
          </p>
        </div>

        <QuotaBanner quota={quota} />

        {deploying ? (
          <DeploymentProgress job={deploying} onDeployAnother={() => setDeploying(null)} />
        ) : (
          <>
            {showTabs && (
              <div className="flex flex-wrap gap-1 bg-gray-900 rounded-xl p-1 w-fit">
                {tabs.map((t) => (
                  <button key={t} onClick={() => setTab(t)} className={tabCls(tab === t)}>
                    <span className="flex items-center gap-2">
                      <TabIcon tab={t} />
                      {tabLabels[t]}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {tab === 'image' && canProvision && <CloudImageForm onStarted={setDeploying} lease={quota?.lease} />}
            {tab === 'template' && canProvision && <CloneForm onStarted={setDeploying} lease={quota?.lease} />}
            {tab === 'create' && canCreate && <CreateForm onStarted={setDeploying} lease={quota?.lease} />}

            <RecentProvisions />
          </>
        )}
      </div>
    </Layout>
  );
}

function TabIcon({ tab }) {
  if (tab === 'image') {
    return (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z" />
      </svg>
    );
  }
  if (tab === 'template') {
    return (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.5a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75" />
      </svg>
    );
  }
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
    </svg>
  );
}

// ── Deployment progress stepper ─────────────────────────────────────────────
// Polls the provisioning job until it reaches a terminal state and renders a
// live stepper so users see what stage the deploy is in instead of a spinner.

function DeploymentProgress({ job, onDeployAnother }) {
  const navigate = useNavigate();
  const [row, setRow] = useState(null);
  const [failedPoll, setFailedPoll] = useState(false);

  useEffect(() => {
    let active = true;
    let timer;
    const tick = async () => {
      try {
        const r = await api.get(`/provision/status/${job.id}`);
        if (!active) return;
        setRow(r.data);
        setFailedPoll(false);
        const done = PROVISION_TERMINAL.includes(r.data.status);
        if (!done) timer = setTimeout(tick, 2000);
      } catch {
        if (!active) return;
        setFailedPoll(true);
        timer = setTimeout(tick, 3000);
      }
    };
    tick();
    return () => { active = false; clearTimeout(timer); };
  }, [job.id]);

  const status = row?.status;
  const steps = row?.steps || [];
  const isError = PROVISION_FAILED.includes(status);
  const isReady = status === 'ready' || status === 'warning';
  const isWarning = status === 'warning';
  const doneCount = steps.filter((s) => ['done', 'skipped'].includes(s.status)).length;
  const pct = steps.length ? Math.round((doneCount / steps.length) * 100) : 0;

  const openVm = () => navigate(`/vm/${job.nodeRef}/${job.vmid}`);

  return (
    <div className="space-y-4">
      <button
        onClick={onDeployAnother}
        className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-white transition-colors"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
        {isReady || isError ? 'Deploy another' : 'Back'}
      </button>

      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
        <div className="flex items-start justify-between mb-5">
          <div>
            <h3 className="text-white font-semibold flex items-center gap-2">
              {job.name || `VM ${job.vmid}`}
              <span className="text-xs text-gray-500 font-mono">VMID {job.vmid}</span>
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              {isReady ? 'Deployment complete' : isError ? 'Deployment failed' : 'Deploying…'}
            </p>
          </div>
          <StatusPill status={status} />
        </div>

        {/* Progress bar */}
        <div className="h-1.5 bg-gray-800 rounded-full overflow-hidden mb-6">
          <div
            className={`h-full transition-all duration-500 ${isError ? 'bg-red-500' : isReady ? 'bg-green-500' : 'bg-blue-500'}`}
            style={{ width: `${isReady ? 100 : pct}%` }}
          />
        </div>

        {/* Steps */}
        <ol className="space-y-1">
          {steps.length === 0 && !row && (
            <li className="text-sm text-gray-500 py-2">Starting deployment…</li>
          )}
          {steps.map((s) => (
            <li key={s.key} className="flex items-start gap-3 py-1.5">
              <StepIcon status={s.status} />
              <div className="min-w-0">
                <p className={`text-sm ${
                  s.status === 'active' ? 'text-white font-medium'
                  : s.status === 'done' ? 'text-gray-300'
                  : s.status === 'error' ? 'text-red-400'
                  : s.status === 'skipped' ? 'text-gray-500'
                  : 'text-gray-500'
                }`}>{s.label}</p>
                {s.note && <p className="text-xs text-amber-400/80 mt-0.5">{s.note}</p>}
              </div>
            </li>
          ))}
        </ol>

        {isWarning && row?.status_detail && (
          <p className="text-xs text-amber-400 bg-amber-900/20 border border-amber-800/30 rounded-xl p-3 mt-5">
            {row.status_detail}
          </p>
        )}
        {isError && (
          <p className="text-xs text-red-400 bg-red-900/20 border border-red-800/30 rounded-xl p-3 mt-5">
            {row?.status_detail || 'The Proxmox task failed. Check the Proxmox task log for details.'}
          </p>
        )}
        {failedPoll && !isError && !isReady && (
          <p className="text-xs text-gray-500 mt-4">Lost contact with the server — retrying…</p>
        )}

        {(isReady || isError) && (
          <div className="flex gap-2 mt-6">
            {(isReady || isWarning) && (
              <button onClick={openVm} className="flex-1 btn-primary rounded-xl py-2.5 text-sm font-semibold transition-all shadow-lg shadow-blue-600/20">
                Open VM
              </button>
            )}
            <button onClick={onDeployAnother} className={`${isReady ? 'px-5' : 'flex-1'} bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-xl py-2.5 text-sm font-semibold transition-all`}>
              Deploy another
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function StatusPill({ status }) {
  const cls = {
    creating: 'bg-yellow-500/10 text-yellow-400 ring-yellow-500/20',
    cloning: 'bg-yellow-500/10 text-yellow-400 ring-yellow-500/20',
    configuring: 'bg-blue-500/10 text-blue-400 ring-blue-500/20',
    ready: 'bg-green-500/10 text-green-400 ring-green-500/20',
    warning: 'bg-amber-500/10 text-amber-400 ring-amber-500/20',
    error: 'bg-red-500/10 text-red-400 ring-red-500/20',
    timeout: 'bg-red-500/10 text-red-400 ring-red-500/20',
    needs_review: 'bg-red-500/10 text-red-400 ring-red-500/20',
  }[status] || 'bg-gray-500/10 text-gray-400 ring-gray-500/20';
  const inFlight = ['creating', 'cloning', 'configuring'].includes(status);
  return (
    <span className={`text-xs px-2.5 py-1 rounded-full ring-1 ${cls}`}>
      {inFlight ? (
        <span className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
          {status}
        </span>
      ) : (status || 'pending')}
    </span>
  );
}

function StepIcon({ status }) {
  if (status === 'done') {
    return (
      <span className="mt-0.5 w-5 h-5 rounded-full bg-green-500/15 flex items-center justify-center flex-shrink-0">
        <svg className="w-3 h-3 text-green-400" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
      </span>
    );
  }
  if (status === 'active') {
    return (
      <span className="mt-0.5 w-5 h-5 flex items-center justify-center flex-shrink-0">
        <span className="w-4 h-4 border-2 border-blue-400/30 border-t-blue-400 rounded-full animate-spin" />
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="mt-0.5 w-5 h-5 rounded-full bg-red-500/15 flex items-center justify-center flex-shrink-0">
        <svg className="w-3 h-3 text-red-400" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
      </span>
    );
  }
  if (status === 'skipped') {
    return (
      <span className="mt-0.5 w-5 h-5 rounded-full bg-gray-700/40 flex items-center justify-center flex-shrink-0">
        <svg className="w-3 h-3 text-gray-500" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14" /></svg>
      </span>
    );
  }
  return (
    <span className="mt-0.5 w-5 h-5 flex items-center justify-center flex-shrink-0">
      <span className="w-2 h-2 rounded-full bg-gray-700" />
    </span>
  );
}

// ── Cloud-init sub-form (shared visual block) ───────────────────────────────

// Non-admins must deploy onto one of their VLANs (the backend rejects them otherwise),
// so say so up front instead of after submit, and preselect when there is only one.
function VlanField({ vlans, isAdmin, value, onChange }) {
  const selectId = useId();
  const onlyTag = !isAdmin && vlans?.length === 1 ? String(vlans[0].tag) : '';
  useEffect(() => {
    if (onlyTag && !value) onChange(onlyTag);
  }, [onlyTag, value, onChange]);

  if (!vlans) return null;
  if (vlans.length === 0) {
    if (isAdmin) return null;
    return (
      <PrereqCallout
        card={false}
        title="No VLAN assigned to your account"
        detail="Every VM you deploy has to be placed on one of your VLANs."
        ask={{ kind: 'access', wanted: { what: 'network' }, label: 'Ask for a network' }}
      />
    );
  }
  return (
    <div>
      <label htmlFor={selectId} className="block text-xs text-gray-400 mb-1.5 font-medium">VLAN</label>
      <select id={selectId} value={value} onChange={e => onChange(e.target.value)} className={inputCls} required={!isAdmin}>
        {isAdmin
          ? <option value="">No VLAN (untagged)</option>
          : <option value="" disabled>Select a VLAN…</option>}
        {vlans.map(v => <option key={v.id} value={v.tag}>{v.name} (Tag {v.tag})</option>)}
      </select>
    </div>
  );
}

function CloudInitFields({ ci, setCi, sshKeys, defaultUser }) {
  const toggleKey = (id) => {
    setCi(c => ({ ...c, keyIds: c.keyIds.includes(id) ? c.keyIds.filter(k => k !== id) : [...c.keyIds, id] }));
  };
  // A cloud image has no default password and a locked default user, so a deploy
  // with neither credential produces a VM nobody can log into. Same rule the API
  // enforces (utils/cloudInitCredentials.js).
  const loginMissing = cloudInitLoginMissing({ password: ci.password, keyIds: ci.keyIds, keys: sshKeys });
  return (
    <div className="border border-gray-800 rounded-2xl p-4 space-y-4">
      <div>
        <p className="text-xs font-semibold text-cyan-400 uppercase tracking-wider">Cloud-Init Setup</p>
        <p className="text-xs text-gray-400 mt-0.5">Guest account and network are applied on first boot.</p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-xs text-gray-400 mb-1.5 font-medium">Username</label>
          {/* Unknown default user: ask for one rather than leave the login name a guess. */}
          <input type="text" value={ci.user} onChange={e => setCi(c => ({ ...c, user: e.target.value }))} className={inputCls} placeholder={defaultUser || 'required'} required={!defaultUser} autoComplete="off" />
          <p className="text-xs text-gray-600 mt-1">
            {defaultUser
              ? <>Leave blank to log in as <span className="font-mono text-gray-400">{defaultUser}</span>, this image's default user.</>
              : "This image's default user is unknown, so set a username."}
          </p>
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1.5 font-medium">Password</label>
          <input type="password" minLength={12} value={ci.password} onChange={e => setCi(c => ({ ...c, password: e.target.value }))} className={inputCls} placeholder="min. 12 characters" autoComplete="new-password" />
        </div>
      </div>

      <div>
        <label className="block text-xs text-gray-400 mb-1.5 font-medium">SSH Keys</label>
        {sshKeys.length > 0 ? (
          <div className="space-y-1.5">
            {sshKeys.map(k => {
              // Keys with no stored public key are shown but not selectable —
              // cloud-init installs the public half, so there is nothing to
              // inject. Saying why beats hiding the key the user is looking for.
              const reason = unusableKeyReason(k);
              return (
                <label
                  key={k.id}
                  className={`flex items-start gap-2.5 text-sm ${reason ? 'text-gray-600 cursor-not-allowed' : 'text-gray-300 cursor-pointer'}`}
                >
                  <input
                    type="checkbox"
                    checked={!reason && ci.keyIds.includes(k.id)}
                    onChange={() => toggleKey(k.id)}
                    disabled={!!reason}
                    className="accent-orange-600 mt-0.5 disabled:opacity-40"
                  />
                  <span className="min-w-0">
                    <span className="font-mono text-xs">{k.name}</span>
                    {reason && (
                      <span className="block text-[11px] text-amber-500/80 mt-0.5">
                        {NO_PUBLIC_KEY_LABEL} — {reason}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
            {sshKeys.some(k => !isUsableKey(k)) && (
              <p className="text-[11px] text-gray-400 pt-0.5">Fix a key under SSH Keys to make it selectable here.</p>
            )}
          </div>
        ) : (
          <p className="text-xs text-gray-400">No SSH keys yet — add one under SSH Keys to get key-based login.</p>
        )}
      </div>

      {loginMissing && (
        <div className="flex gap-2.5 text-xs text-amber-300 bg-amber-900/20 border border-amber-800/40 rounded-xl p-3">
          <svg className="w-4 h-4 flex-shrink-0 text-amber-400 mt-px" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
          <div className="space-y-2">
            <p>{NO_LOGIN_MESSAGE} A cloud-init guest has no default password and a locked default user.</p>
            <label className="flex items-center gap-2 text-gray-300 cursor-pointer">
              <input type="checkbox" checked={!!ci.allowNoLogin} onChange={e => setCi(c => ({ ...c, allowNoLogin: e.target.checked }))} className="accent-orange-600" />
              I know this VM will have no login
            </label>
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-4">
        <div>
          <label className="block text-xs text-gray-400 mb-1.5 font-medium">Network</label>
          <select value={ci.ipMode} onChange={e => setCi(c => ({ ...c, ipMode: e.target.value }))} className={inputCls}>
            <option value="dhcp">DHCP</option>
            <option value="static">Static IP</option>
          </select>
        </div>
        {ci.ipMode === 'static' && (
          <>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">IP / CIDR</label>
              <input type="text" value={ci.ipAddress} onChange={e => setCi(c => ({ ...c, ipAddress: e.target.value }))} className={inputCls} placeholder="10.0.20.50/24" required />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Gateway</label>
              <input type="text" value={ci.ipGateway} onChange={e => setCi(c => ({ ...c, ipGateway: e.target.value }))} className={inputCls} placeholder="10.0.20.1" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function fmtSize(bytes) {
  if (!bytes) return '';
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

// ── Create from Cloud Image (direct, no template) ───────────────────────────

function CloudImageForm({ onStarted, lease }) {
  const { user } = useAuth();
  // Whether *this* viewer can fix an empty catalog themselves, or has to ask.
  const canManageTemplates = !!(user?.isAdmin || user?.permissions?.canManageTemplates);
  const [images, setImages] = useState([]);
  const [selected, setSelected] = useState(null);
  const [storages, setStorages] = useState([]);
  const [bridges, setBridges] = useState([]);
  const [users, setUsers] = useState([]);
  const [vlans, setVlans] = useState(null); // null until loaded
  const noVlan = !user?.isAdmin && vlans?.length === 0;
  const [sshKeys, setSshKeys] = useState([]);
  const [form, setForm] = useState({ name: '', cores: 2, memory: 2, diskGb: 20, storage: '', bridge: 'vmbr0', description: '', assignTo: '', vlanTag: '', start: true });
  const [ci, setCi] = useState({ user: '', password: '', keyIds: [], ipMode: 'dhcp', ipAddress: '', ipGateway: '' });
  // Chosen deploy host (admins). Defaults to the image's own host; can be any
  // host the image is reachable from (shared storage), from image.deployTargets.
  const [targetNode, setTargetNode] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true); setLoadError(null);
    api.get('/provision/images')
      .then(r => setImages(r.data))
      .catch(e => setLoadError(e))
      .finally(() => setLoading(false));
  }, [attempt]);

  useEffect(() => {
    api.get('/vms/my-vlans').then(r => setVlans(r.data)).catch(() => {});
    // Unusable keys are kept in the list and disabled in the picker, so a user
    // whose key has no public half can see why it isn't offered.
    api.get('/ssh/keys').then(r => setSshKeys(r.data || [])).catch(() => {});
    if (user?.isAdmin) {
      api.get('/admin/users').then(r => setUsers(r.data)).catch(() => {});
    }
  }, [user?.isAdmin]);

  // When an image is picked, load storages (images-capable) on its node —
  // admins only: non-admin deploys are placed automatically by the backend
  // (least-busy host with room), so they pick neither host nor storage.
  // Bridges are admin-only (networks route is admin-gated); others default to vmbr0.
  useEffect(() => {
    if (!selected) return;
    // Storage + networks belong to the CHOSEN host, which for a shared-storage
    // image can differ from the host it was downloaded on.
    const node = targetNode || selected.nodeRef;
    if (user?.isAdmin) {
      api.get(`/provision/nodes/${node}/storages`)
        .then(r => {
          const imgCapable = r.data.filter(s => s.content?.includes('images'));
          setStorages(imgCapable);
          // Prefer this host's per-host default target (pool names differ per
          // host), then the legacy single default, then local-lvm, then first.
          const hostDefault = selected.deployTargets?.find(t => t.nodeRef === node)?.defaultStorage;
          setForm(f => ({ ...f, storage:
            imgCapable.find(s => s.storage === hostDefault)?.storage
            || imgCapable.find(s => s.storage === selected.default_storage)?.storage
            || imgCapable.find(s => s.storage === 'local-lvm')?.storage
            || imgCapable[0]?.storage || '' }));
        })
        .catch(() => setStorages([]));
    }
    if (user?.isAdmin) {
      api.get(`/provision/nodes/${node}/networks`)
        .then(r => {
          setBridges(r.data);
          if (r.data.length > 0 && !r.data.find(b => b.iface === 'vmbr0')) {
            setForm(f => ({ ...f, bridge: r.data[0].iface }));
          }
        })
        .catch(() => setBridges([]));
    }
  }, [selected, targetNode, user?.isAdmin]);

  const selectImage = (img) => {
    setSelected(img);
    setTargetNode(img.nodeRef);
    setForm({ name: '', cores: 2, memory: 2, diskGb: 20, storage: '', bridge: 'vmbr0', description: '', assignTo: '', vlanTag: '', start: true });
    setCi({ user: '', password: '', keyIds: [], ipMode: 'dhcp', ipAddress: '', ipGateway: '', allowNoLogin: false });
  };

  // Every cloud image is cloud-init only, so a credential is mandatory unless
  // the user explicitly opts out.
  const loginMissing = cloudInitLoginMissing({ password: ci.password, keyIds: ci.keyIds, keys: sshKeys }) && !ci.allowNoLogin;

  const submit = async (e) => {
    e.preventDefault();
    if (loginMissing) { setError(NO_LOGIN_MESSAGE); return; }
    setSaving(true); setError('');
    try {
      const r = await api.post('/provision/from-image', {
        imageId: selected.id,
        name: form.name,
        cores: parseInt(form.cores),
        memoryGb: parseFloat(form.memory),
        diskGb: parseInt(form.diskGb),
        storage: user?.isAdmin ? form.storage : undefined,
        targetNode: user?.isAdmin ? targetNode : undefined,
        bridge: form.bridge,
        description: form.description,
        assignTo: form.assignTo || undefined,
        vlanTag: form.vlanTag || undefined,
        start: form.start,
        ciUser: ci.user || undefined,
        ciPassword: ci.password || undefined,
        sshKeyIds: ci.keyIds.length > 0 ? ci.keyIds : undefined,
        allowNoLogin: ci.allowNoLogin || undefined,
        ipMode: ci.ipMode,
        ipAddress: ci.ipMode === 'static' ? ci.ipAddress : undefined,
        ipGateway: ci.ipMode === 'static' ? (ci.ipGateway || undefined) : undefined,
      });
      onStarted({ id: r.data.id, nodeRef: routeNode(r.data), vmid: r.data.vmid, name: form.name });
    } catch (e) {
      setError(normalizeApiError(e, 'Failed to create VM'));
    } finally { setSaving(false); }
  };

  if (loading) {
    return <div className="space-y-4">{[1, 2].map(i => <div key={i} className="h-24 bg-gray-900 rounded-2xl animate-pulse" />)}</div>;
  }

  if (loadError) return (
    <div className="space-y-3">
      <ErrorCallout error={loadError} fallback="Failed to load cloud images" />
      <button type="button" onClick={() => setAttempt(a => a + 1)} className="text-xs text-blue-400 hover:text-blue-300 focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500">Retry</button>
    </div>
  );

  if (images.length === 0) {
    return (
      <PrereqCallout
        title="No cloud images available"
        detail="Deploying from a cloud image needs one downloaded onto a Proxmox storage as import content first. Only images that finished downloading show up here."
        to={canManageTemplates ? '/admin/templates' : undefined}
        actionLabel="Add a cloud image"
        ask={{ kind: 'other', wanted: { subject: 'A cloud image to create VMs from' }, label: 'Ask for an image' }}
      />
    );
  }

  // Admins see one card per host holding the image (picking the card picks the
  // deploy host); users see each image once — placement is automatic.
  const visibleImages = user?.isAdmin
    ? images
    : [...new Map(images.map(img => [img.url || img.id, img])).values()];

  if (!selected) {
    return (
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Choose a cloud image</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {visibleImages.map(img => (
            <button
              key={img.id}
              onClick={() => selectImage(img)}
              className="bg-gray-900 border border-gray-800 rounded-2xl p-5 text-left hover:border-cyan-500/50 hover:shadow-lg hover:shadow-cyan-500/5 transition-all group"
            >
              <div className="flex items-center gap-3 mb-2">
                <div className="w-10 h-10 bg-cyan-500/10 rounded-xl flex items-center justify-center group-hover:bg-cyan-500/20 transition-colors">
                  <svg className="w-5 h-5 text-cyan-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-white font-semibold group-hover:text-cyan-400 transition-colors">{img.name}</h3>
                  <p className="text-xs text-gray-500 font-mono">
                    {user?.isAdmin
                      ? `${img.hostName ? `${img.hostName} — ` : ''}${displayNode(img.node)} / ${img.storage}`
                      : 'Auto-placed on the least-busy host'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 text-xs text-gray-500">
                <span className="text-cyan-400">Cloud-Init</span>
                {img.size ? (
                  <>
                    <span className="text-gray-700">|</span>
                    <span>{fmtSize(img.size)}</span>
                  </>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <button
        onClick={() => setSelected(null)}
        className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-white transition-colors"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
        Back to images
      </button>

      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
        <div className="flex items-center gap-3 mb-5 pb-5 border-b border-gray-800">
          <div className="w-10 h-10 bg-cyan-500/10 rounded-xl flex items-center justify-center">
            <svg className="w-5 h-5 text-cyan-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z" />
            </svg>
          </div>
          <div>
            <h3 className="text-white font-semibold">Deploy from: {selected.name}</h3>
            <p className="text-xs text-gray-500 font-mono">
              {user?.isAdmin
                ? (selected.deployTargets?.length > 1
                    ? 'On shared storage — choose the deploy host below'
                    : `Deploys to host: ${selected.hostName ? `${selected.hostName} — ` : ''}${displayNode(selected.node)}`)
                : 'Host is picked automatically — least-busy host with free capacity'}
            </p>
          </div>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">VM Name</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              className={inputCls}
              placeholder="my-new-vm"
              autoFocus
            />
            <VmNamePreview value={form.name} />
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">CPU Cores</label>
              <input type="number" min="1" max="64" value={form.cores} onChange={e => setForm(f => ({ ...f, cores: e.target.value }))} className={inputCls} />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Memory (GB)</label>
              <input type="number" min="0.5" step="0.5" value={form.memory} onChange={e => setForm(f => ({ ...f, memory: e.target.value }))} className={inputCls} />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Disk (GB)</label>
              <input type="number" min="5" value={form.diskGb} onChange={e => setForm(f => ({ ...f, diskGb: e.target.value }))} className={inputCls} />
            </div>
          </div>

          {user?.isAdmin && selected.deployTargets?.length > 1 && (
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Deploy host</label>
              <select value={targetNode} onChange={e => setTargetNode(e.target.value)} className={inputCls}>
                {selected.deployTargets.map(t => (
                  <option key={t.nodeRef} value={t.nodeRef}>
                    {t.hostName ? `${t.hostName} — ` : ''}{displayNode(t.node)}
                  </option>
                ))}
              </select>
              <p className="text-xs text-gray-400 mt-1">This image is on shared storage, so it can be deployed from any of these hosts.</p>
            </div>
          )}

          {user?.isAdmin ? (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-gray-400 mb-1.5 font-medium">Disk Storage</label>
                {storages.length > 0 ? (
                  <select value={form.storage} onChange={e => setForm(f => ({ ...f, storage: e.target.value }))} className={inputCls} required>
                    <option value="">Select...</option>
                    {storages.map(s => <option key={s.storage} value={s.storage}>{s.storage} ({s.type})</option>)}
                  </select>
                ) : (
                  <input type="text" value={form.storage} onChange={e => setForm(f => ({ ...f, storage: e.target.value }))} className={inputCls} placeholder="local-lvm" required />
                )}
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1.5 font-medium">Network Bridge</label>
                <select value={form.bridge} onChange={e => setForm(f => ({ ...f, bridge: e.target.value }))} className={inputCls}>
                  {bridges.map(b => <option key={b.iface} value={b.iface}>{b.iface}{b.comments ? ` — ${b.comments}` : ''}</option>)}
                  {bridges.length === 0 && <option value="vmbr0">vmbr0</option>}
                </select>
              </div>
            </div>
          ) : (
            <p className="text-xs text-gray-500 bg-gray-950/60 border border-gray-800 rounded-xl p-3">
              Host and storage are picked automatically — your VM lands on the least-busy Proxmox host
              that has enough free memory and disk space.
            </p>
          )}

          <VlanField vlans={vlans} isAdmin={!!user?.isAdmin} value={form.vlanTag} onChange={vlanTag => setForm(f => ({ ...f, vlanTag }))} />

          <CloudInitFields ci={ci} setCi={setCi} sshKeys={sshKeys} defaultUser={imageDefaultUser(selected)} />

          {user?.isAdmin && (
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Assign to User</label>
              <select value={form.assignTo} onChange={e => setForm(f => ({ ...f, assignTo: e.target.value }))} className={inputCls}>
                <option value="">No assignment</option>
                {users.map(u => <option key={u.id} value={u.id}>{u.username}{u.is_admin ? ' (admin)' : ''}</option>)}
              </select>
              <p className="text-xs text-gray-400 mt-1">Admins can see all VMs without an assignment.</p>
            </div>
          )}

          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">Description (optional)</label>
            <textarea
              value={form.description}
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              className={`${inputCls} h-16 resize-none`}
              placeholder="What's this VM for?"
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm text-gray-300 cursor-pointer">
            <input type="checkbox" checked={form.start} onChange={e => setForm(f => ({ ...f, start: e.target.checked }))} className="accent-blue-600" />
            Start the VM after deployment
          </label>

          <LeaseNote lease={lease} />

          {error && <ErrorCallout error={error} />}

          <button
            type="submit"
            disabled={saving || (user?.isAdmin && !form.storage) || loginMissing || noVlan}
            title={loginMissing ? NO_LOGIN_MESSAGE : undefined}
            className="w-full btn-primary rounded-xl py-3 text-sm font-semibold transition-all shadow-lg shadow-blue-600/20"
          >
            {saving ? 'Starting deployment...' : 'Deploy VM'}
          </button>
        </form>
      </div>
    </div>
  );
}

// ── Clone from Template ─────────────────────────────────────────────────────

function CloneForm({ onStarted, lease }) {
  const { user } = useAuth();
  const canManageTemplates = !!(user?.isAdmin || user?.permissions?.canManageTemplates);
  const [templates, setTemplates] = useState([]);
  const [selected, setSelected] = useState(null);
  const [storages, setStorages] = useState([]);
  const [users, setUsers] = useState([]);
  const [vlans, setVlans] = useState(null); // null until loaded
  const noVlan = !user?.isAdmin && vlans?.length === 0;
  const [sshKeys, setSshKeys] = useState([]);
  const [form, setForm] = useState({ name: '', cores: '', memory: '', diskGb: '', storage: '', description: '', assignTo: '', vlanTag: '' });
  const [ci, setCi] = useState({ user: '', password: '', keyIds: [], ipMode: 'dhcp', ipAddress: '', ipGateway: '' });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true); setLoadError(null);
    api.get('/provision/templates')
      .then(r => setTemplates(r.data))
      .catch(e => setLoadError(e))
      .finally(() => setLoading(false));
  }, [attempt]);

  useEffect(() => {
    api.get('/vms/my-vlans').then(r => setVlans(r.data)).catch(() => {});
    // Unusable keys are kept in the list and disabled in the picker, so a user
    // whose key has no public half can see why it isn't offered.
    api.get('/ssh/keys').then(r => setSshKeys(r.data || [])).catch(() => {});
    if (user?.isAdmin) {
      api.get('/admin/users').then(r => setUsers(r.data)).catch(() => {});
    }
  }, [user?.isAdmin]);

  // Fetch storages when a template is selected
  useEffect(() => {
    if (!selected) return;
    api.get(`/provision/nodes/${routeNode(selected)}/storages`)
      .then(r => setStorages(r.data))
      .catch(() => setStorages([]));
  }, [selected]);

  const selectTemplate = (t) => {
    setSelected(t);
    setForm({
      name: '',
      cores: t.default_cores,
      memory: Math.round(t.default_memory / 1024 * 10) / 10,
      diskGb: t.default_disk_gb,
      storage: t.default_storage,
      description: '',
    });
    setCi({ user: '', password: '', keyIds: [], ipMode: 'dhcp', ipAddress: '', ipGateway: '', allowNoLogin: false });
  };

  // A cloud-init template gets its credentials from cloud-init and nothing else,
  // so one of password / SSH key is mandatory. Other templates bring their own.
  const loginMissing = !!selected?.cloud_init
    && cloudInitLoginMissing({ password: ci.password, keyIds: ci.keyIds, keys: sshKeys }) && !ci.allowNoLogin;

  const submit = async (e) => {
    e.preventDefault();
    if (loginMissing) { setError(NO_LOGIN_MESSAGE); return; }
    setSaving(true); setError('');
    try {
      const r = await api.post('/provision/clone', {
        templateId: selected.id,
        name: form.name,
        cores: parseInt(form.cores),
        memoryGb: parseFloat(form.memory),
        diskGb: parseInt(form.diskGb),
        storage: form.storage,
        description: form.description,
        assignTo: form.assignTo || undefined,
        vlanTag: form.vlanTag || undefined,
        ...(selected.cloud_init ? {
          ciUser: ci.user || undefined,
          ciPassword: ci.password || undefined,
          sshKeyIds: ci.keyIds.length > 0 ? ci.keyIds : undefined,
          allowNoLogin: ci.allowNoLogin || undefined,
          ipMode: ci.ipMode,
          ipAddress: ci.ipMode === 'static' ? ci.ipAddress : undefined,
          ipGateway: ci.ipMode === 'static' ? (ci.ipGateway || undefined) : undefined,
        } : {}),
      });
      onStarted({ id: r.data.id, nodeRef: routeNode(r.data), vmid: r.data.vmid, name: form.name });
    } catch (e) {
      setError(normalizeApiError(e, 'Failed to create VM'));
    } finally { setSaving(false); }
  };

  if (loading) {
    return <div className="space-y-4">{[1, 2].map(i => <div key={i} className="h-24 bg-gray-900 rounded-2xl animate-pulse" />)}</div>;
  }

  if (loadError) return (
    <div className="space-y-3">
      <ErrorCallout error={loadError} fallback="Failed to load templates" />
      <button type="button" onClick={() => setAttempt(a => a + 1)} className="text-xs text-blue-400 hover:text-blue-300 focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500">Retry</button>
    </div>
  );

  if (templates.length === 0) {
    return (
      <PrereqCallout
        title="No templates available"
        detail="Cloning needs a Proxmox VM registered as an enabled template in the portal. A template that exists in Proxmox but was never registered here will not appear."
        to={canManageTemplates ? '/admin/templates' : undefined}
        actionLabel="Register a template"
        ask={{ kind: 'other', wanted: { subject: 'A template to create VMs from' }, label: 'Ask for a template' }}
      />
    );
  }

  if (!selected) {
    return (
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Choose a template</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {templates.map(t => (
            <button
              key={t.id}
              onClick={() => selectTemplate(t)}
              className="bg-gray-900 border border-gray-800 rounded-2xl p-5 text-left hover:border-blue-500/50 hover:shadow-lg hover:shadow-blue-500/5 transition-all group"
            >
              <div className="flex items-center gap-3 mb-2">
                <div className="w-10 h-10 bg-blue-500/10 rounded-xl flex items-center justify-center group-hover:bg-blue-500/20 transition-colors">
                  <svg className="w-5 h-5 text-blue-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m3.75 9v6m3-3H9m1.5-12H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-white font-semibold group-hover:text-blue-400 transition-colors">{t.name}</h3>
                  <p className="text-xs text-gray-500 font-mono">{displayNode(t.node)} / VMID {t.vmid}</p>
                </div>
              </div>
              {t.description && <p className="text-xs text-gray-500 mb-2">{t.description}</p>}
              <div className="flex items-center gap-3 text-xs text-gray-500">
                <span>{t.default_cores} cores</span>
                <span className="text-gray-700">|</span>
                <span>{t.default_memory >= 1024 ? `${(t.default_memory / 1024).toFixed(t.default_memory % 1024 === 0 ? 0 : 1)} GB` : `${t.default_memory} MB`} RAM</span>
                <span className="text-gray-700">|</span>
                <span>{t.default_disk_gb} GB disk</span>
                {t.cloud_init ? (
                  <>
                    <span className="text-gray-700">|</span>
                    <span className="text-cyan-400">Cloud-Init</span>
                  </>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <button
        onClick={() => setSelected(null)}
        className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-white transition-colors"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
        Back to templates
      </button>

      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
        <div className="flex items-center gap-3 mb-5 pb-5 border-b border-gray-800">
          <div className="w-10 h-10 bg-blue-500/10 rounded-xl flex items-center justify-center">
            <svg className="w-5 h-5 text-blue-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m3.75 9v6m3-3H9m1.5-12H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
            </svg>
          </div>
          <div>
            <h3 className="text-white font-semibold">Cloning: {selected.name}</h3>
            <p className="text-xs text-gray-500 font-mono">{displayNode(selected.node)} / VMID {selected.vmid}</p>
          </div>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">VM Name</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              className={inputCls}
              placeholder="my-new-vm"
              autoFocus
            />
            <VmNamePreview value={form.name} />
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">CPU Cores</label>
              <input type="number" min="1" max="64" value={form.cores} onChange={e => setForm(f => ({ ...f, cores: e.target.value }))} className={inputCls} />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Memory (GB)</label>
              <input type="number" min="0.5" step="0.5" value={form.memory} onChange={e => setForm(f => ({ ...f, memory: e.target.value }))} className={inputCls} />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Disk (GB)</label>
              <input type="number" min="1" value={form.diskGb} onChange={e => setForm(f => ({ ...f, diskGb: e.target.value }))} className={inputCls} />
            </div>
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">Storage</label>
            {storages.length > 0 ? (
              <select
                value={form.storage}
                onChange={e => setForm(f => ({ ...f, storage: e.target.value }))}
                className={inputCls}
              >
                {!storages.find(s => s.storage === form.storage) && form.storage && (
                  <option value={form.storage}>{form.storage}</option>
                )}
                {storages.filter(s => s.content?.includes('images')).map(s => (
                  <option key={s.storage} value={s.storage}>{s.storage} ({s.type})</option>
                ))}
              </select>
            ) : (
              <input type="text" value={form.storage} onChange={e => setForm(f => ({ ...f, storage: e.target.value }))} className={inputCls} placeholder="local-lvm" />
            )}
          </div>

          <VlanField vlans={vlans} isAdmin={!!user?.isAdmin} value={form.vlanTag} onChange={vlanTag => setForm(f => ({ ...f, vlanTag }))} />

          {!!selected.cloud_init && <CloudInitFields ci={ci} setCi={setCi} sshKeys={sshKeys} defaultUser={imageDefaultUser(selected)} />}

          {user?.isAdmin && (
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Assign to User</label>
              <select value={form.assignTo} onChange={e => setForm(f => ({ ...f, assignTo: e.target.value }))} className={inputCls}>
                <option value="">No assignment</option>
                {users.map(u => <option key={u.id} value={u.id}>{u.username}{u.is_admin ? ' (admin)' : ''}</option>)}
              </select>
              <p className="text-xs text-gray-400 mt-1">Admins can see all VMs without an assignment.</p>
            </div>
          )}

          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">Description (optional)</label>
            <textarea
              value={form.description}
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              className={`${inputCls} h-16 resize-none`}
              placeholder="What's this VM for?"
            />
          </div>

          <LeaseNote lease={lease} />

          {error && <ErrorCallout error={error} />}

          <button
            type="submit"
            disabled={saving || loginMissing || noVlan}
            title={loginMissing ? NO_LOGIN_MESSAGE : undefined}
            className="w-full btn-primary rounded-xl py-3 text-sm font-semibold transition-all shadow-lg shadow-blue-600/20"
          >
            {saving ? 'Creating VM...' : 'Create VM'}
          </button>
        </form>
      </div>
    </div>
  );
}

// ── Create from Scratch (admin only) ────────────────────────────────────────

function CreateForm({ onStarted, lease }) {
  const { user } = useAuth();
  const isAdmin = !!user?.isAdmin;
  const [nodes, setNodes] = useState([]);
  const [maint, setMaint] = useState([]);
  const [storages, setStorages] = useState([]);
  const [isos, setIsos] = useState([]);
  const [bridges, setBridges] = useState([]);
  const [users, setUsers] = useState([]);
  const [vlans, setVlans] = useState(null); // null until loaded
  const noVlan = !user?.isAdmin && vlans?.length === 0;
  const [form, setForm] = useState({
    node: '', name: '', cores: 2, memory: 2,
    diskSize: '20', storage: '', iso: '', bridge: 'vmbr0',
    ostype: 'l26', bios: 'seabios', scsihw: 'virtio-scsi-single',
    description: '', assignTo: '', vlanTag: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/provision/nodes').then(r => setNodes(r.data)).catch(e => setError(normalizeApiError(e, 'Failed to load nodes')));
    api.get('/vms/my-vlans').then(r => setVlans(r.data)).catch(() => {});
    api.get('/portal/status').then(r => setMaint(r.data.maintenance || [])).catch(() => {});
    if (user?.isAdmin) {
      api.get('/admin/users').then(r => setUsers(r.data)).catch(() => {});
    }
  }, [user?.isAdmin]);

  // A node draining for maintenance is greyed out in the picker with its reason.
  const maintenanceFor = (n) => maint.find(m => m.nodeRef === routeNode(n) || m.node === displayNode(n.node));

  useEffect(() => {
    if (!form.node) return;
    api.get(`/provision/nodes/${form.node}/storages`).then(r => {
      setStorages(r.data);
      if (r.data.length > 0) {
        const lvm = r.data.find(s => s.storage === 'local-lvm') || r.data[0];
        setForm(f => (f.storage ? f : { ...f, storage: lvm.storage }));
      }
    }).catch(() => {});
    // The networks list is admin-only; non-admins are pinned to vmbr0 on the
    // backend and don't see the bridge field, so skip the fetch entirely.
    if (isAdmin) {
      api.get(`/provision/nodes/${form.node}/networks`).then(r => {
        setBridges(r.data);
        if (r.data.length > 0) {
          setForm(f => (r.data.some(b => b.iface === f.bridge) ? f : { ...f, bridge: r.data[0].iface }));
        }
      }).catch(() => {});
    }
  }, [form.node, isAdmin]);

  useEffect(() => {
    if (!form.node || !form.storage) return;
    const isoStorage = storages.find(s => s.content?.includes('iso'));
    if (isoStorage) {
      api.get(`/provision/nodes/${form.node}/isos/${isoStorage.storage}`).then(r => setIsos(r.data)).catch(() => setIsos([]));
    }
  }, [form.node, form.storage, storages]);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const { memory, ...rest } = form;
      const r = await api.post('/provision/create', {
        ...rest,
        memoryGb: parseFloat(memory),
        diskSize: `${form.diskSize}G`,
        assignTo: form.assignTo || undefined,
        vlanTag: form.vlanTag || undefined,
      });
      onStarted({ id: r.data.id, nodeRef: routeNode(r.data), vmid: r.data.vmid, name: form.name });
    } catch (e) {
      setError(normalizeApiError(e, 'Failed to create VM'));
    } finally { setSaving(false); }
  };

  const uniqueNodes = nodes;

  return (
    <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
      <div className="flex items-center gap-3 mb-5 pb-5 border-b border-gray-800">
        <div className="w-10 h-10 bg-purple-500/10 rounded-xl flex items-center justify-center">
          <svg className="w-5 h-5 text-purple-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
          </svg>
        </div>
        <div>
          <h3 className="text-white font-semibold">Create from Scratch</h3>
          <p className="text-xs text-gray-500">Full VM configuration with custom hardware settings</p>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">Node</label>
            <select value={form.node} onChange={e => setForm(f => ({ ...f, node: e.target.value }))} className={inputCls} required>
              <option value="">Select node...</option>
              {uniqueNodes.map(n => {
                const m = maintenanceFor(n);
                return (
                  <option key={routeNode(n)} value={routeNode(n)} disabled={!!m}>
                    {displayNode(n.node)}{n.hostName ? ` (${n.hostName})` : ''}
                    {m ? ` — MAINTENANCE${m.untilLabel ? ` until ~${m.untilLabel}` : ''}${m.reason ? `: ${m.reason}` : ''}` : ''}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">VM Name</label>
            <input type="text" required value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className={inputCls} placeholder="my-vm" />
            <VmNamePreview value={form.name} />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">CPU Cores</label>
            <input type="number" min="1" max="128" value={form.cores} onChange={e => setForm(f => ({ ...f, cores: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">Memory (GB)</label>
            <input type="number" min="0.5" step="0.5" value={form.memory} onChange={e => setForm(f => ({ ...f, memory: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">Disk Size (GB)</label>
            <input type="number" min="1" value={form.diskSize} onChange={e => setForm(f => ({ ...f, diskSize: e.target.value }))} className={inputCls} />
          </div>
        </div>

        <div className={`grid ${isAdmin ? 'grid-cols-2' : 'grid-cols-1'} gap-4`}>
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">Storage</label>
            <select value={form.storage} onChange={e => setForm(f => ({ ...f, storage: e.target.value }))} className={inputCls}>
              <option value="">Select...</option>
              {storages.filter(s => s.content?.includes('images')).map(s => (
                <option key={s.storage} value={s.storage}>{s.storage} ({s.type})</option>
              ))}
            </select>
          </div>
          {/* Network bridge is admin-only — non-admins are pinned to the default
              (vmbr0) on the backend to prevent VLAN-injection via bridge=...,tag=N. */}
          {isAdmin && (
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">Network Bridge</label>
              <select value={form.bridge} onChange={e => setForm(f => ({ ...f, bridge: e.target.value }))} className={inputCls}>
                {bridges.map(b => <option key={b.iface} value={b.iface}>{b.iface}{b.comments ? ` — ${b.comments}` : ''}</option>)}
                {bridges.length === 0 && <option value="vmbr0">vmbr0</option>}
              </select>
            </div>
          )}
        </div>

        <VlanField vlans={vlans} isAdmin={!!user?.isAdmin} value={form.vlanTag} onChange={vlanTag => setForm(f => ({ ...f, vlanTag }))} />

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">ISO Image (optional)</label>
            <select value={form.iso} onChange={e => setForm(f => ({ ...f, iso: e.target.value }))} className={inputCls}>
              <option value="">None</option>
              {isos.map(i => <option key={i.volid} value={i.volid}>{i.volid.split('/').pop()}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">OS Type</label>
            <select value={form.ostype} onChange={e => setForm(f => ({ ...f, ostype: e.target.value }))} className={inputCls}>
              <option value="l26">Linux 2.6+</option>
              <option value="l24">Linux 2.4</option>
              <option value="win11">Windows 11/2022</option>
              <option value="win10">Windows 10/2016/2019</option>
              <option value="win8">Windows 8/2012</option>
              <option value="win7">Windows 7/2008</option>
              <option value="other">Other</option>
            </select>
          </div>
        </div>

        <details className="group">
          <summary className="text-xs text-gray-500 cursor-pointer hover:text-gray-300 transition-colors">Advanced options</summary>
          <div className="grid grid-cols-2 gap-4 mt-3 pt-3 border-t border-gray-800">
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">BIOS</label>
              <select value={form.bios} onChange={e => setForm(f => ({ ...f, bios: e.target.value }))} className={inputCls}>
                <option value="seabios">SeaBIOS (Legacy)</option>
                <option value="ovmf">OVMF (UEFI)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 font-medium">SCSI Controller</label>
              <select value={form.scsihw} onChange={e => setForm(f => ({ ...f, scsihw: e.target.value }))} className={inputCls}>
                <option value="virtio-scsi-single">VirtIO SCSI Single</option>
                <option value="virtio-scsi-pci">VirtIO SCSI</option>
                <option value="lsi">LSI 53C895A</option>
                <option value="megasas">MegaRAID SAS</option>
              </select>
            </div>
          </div>
        </details>

        {user?.isAdmin && (
          <div>
            <label className="block text-xs text-gray-400 mb-1.5 font-medium">Assign to User</label>
            <select value={form.assignTo} onChange={e => setForm(f => ({ ...f, assignTo: e.target.value }))} className={inputCls}>
              <option value="">No assignment</option>
              {users.map(u => <option key={u.id} value={u.id}>{u.username}{u.is_admin ? ' (admin)' : ''}</option>)}
            </select>
            <p className="text-xs text-gray-400 mt-1">Admins can see all VMs without an assignment.</p>
          </div>
        )}

        <div>
          <label className="block text-xs text-gray-400 mb-1.5 font-medium">Description (optional)</label>
          <textarea value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} className={`${inputCls} h-16 resize-none`} placeholder="What's this VM for?" />
        </div>

        <LeaseNote lease={lease} />

        {error && <ErrorCallout error={error} />}

        <button type="submit" disabled={saving || !form.node || !form.name || noVlan} className="w-full btn-primary rounded-xl py-3 text-sm font-semibold transition-all shadow-lg shadow-blue-600/20">
          {saving ? 'Creating VM...' : 'Create VM'}
        </button>
      </form>
    </div>
  );
}

// ── Recent provisioning jobs ────────────────────────────────────────────────

function RecentProvisions() {
  const [jobs, setJobs] = useState([]);
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/provision/status').then(r => setJobs(r.data)).catch(() => {});
    const interval = setInterval(() => {
      api.get('/provision/status').then(r => setJobs(r.data)).catch(() => {});
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  if (jobs.length === 0) return null;

  const statusColors = {
    cloning: 'bg-yellow-500/10 text-yellow-400 ring-yellow-500/20',
    creating: 'bg-yellow-500/10 text-yellow-400 ring-yellow-500/20',
    configuring: 'bg-blue-500/10 text-blue-400 ring-blue-500/20',
    ready: 'bg-green-500/10 text-green-400 ring-green-500/20',
    warning: 'bg-amber-500/10 text-amber-400 ring-amber-500/20',
    error: 'bg-red-500/10 text-red-400 ring-red-500/20',
    timeout: 'bg-red-500/10 text-red-400 ring-red-500/20',
  };

  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Recent Provisions</h2>
      <div className="bg-gray-900 border border-gray-800 rounded-2xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-800 text-gray-500 text-xs uppercase tracking-wider">
              <th className="text-left px-4 py-3">Name</th>
              <th className="text-left px-4 py-3">VMID</th>
              <th className="text-left px-4 py-3">Source</th>
              <th className="text-left px-4 py-3">Status</th>
              <th className="text-left px-4 py-3">Created</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map(j => (
              <tr
                key={j.id}
                className="border-b border-gray-800 last:border-0 hover:bg-gray-800/50 cursor-pointer transition-colors"
                onClick={() => ['ready', 'warning'].includes(j.status) && navigate(`/vm/${routeNode(j)}/${j.vmid}`)}
              >
                <td className="px-4 py-3">
                  <p className="text-white font-medium">{j.name}</p>
                  {j.status_detail && (
                    <p className={`text-xs mt-1 ${j.status === 'warning' ? 'text-amber-400' : 'text-gray-500'}`}>
                      {j.status_detail}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 text-gray-400 font-mono">{j.vmid}</td>
                <td className="px-4 py-3 text-gray-500 text-xs">{j.template_name || j.image_name || '—'}</td>
                <td className="px-4 py-3">
                  <span className={`text-xs px-2 py-0.5 rounded-full ring-1 ${statusColors[j.status] || statusColors.error}`}>
                    {j.status === 'cloning' || j.status === 'creating' || j.status === 'configuring' ? (
                      <span className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                        {j.status}
                      </span>
                    ) : j.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-gray-500 text-xs">{new Date(j.created_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
