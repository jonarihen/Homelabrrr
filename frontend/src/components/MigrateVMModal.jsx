import { useState, useEffect, useRef } from 'react';
import api from '../api.js';
import Callout, { Loading } from './Callout.jsx';
import ErrorCallout from './ErrorCallout.jsx';
import Field, { Checkbox, Select } from './Field.jsx';
import Meter from './Meter.jsx';
import Modal from './Modal.jsx';
import { Button, Row, Rows, TextLink } from './sections.jsx';
import Status, { Tag } from './Status.jsx';
import { routeNode, displayNode } from '../utils/nodeRef.js';

// What happens to a disk, in the words of the plan the backend makes.
const DISK_ACTIONS = { remount: 'stays in place', copy: 'copied', recreate: 'made anew', detach: 'detached' };
const STEPS = { pending: ['off', 'Waiting'], active: ['busy', 'Running'], done: ['ok', 'Done'], error: ['danger', 'Failed'], skipped: ['off', 'Not needed'] };
const diskSize = (gb) => (gb >= 1024 ? `${(gb / 1024).toFixed(1)} TB` : `${Math.round(gb)} GB`);

// Disk-transfer progress scraped from the Proxmox task log. Only rendered when
// the backend actually parsed a percentage — LXC copies (rsync) and the early
// phase of a migration report none, and those only say that they are running.
function TransferProgress({ percent, detail }) {
  return <Meter label={detail || 'Copying'} percent={percent} text={`${percent.toFixed(percent < 10 ? 1 : 0)}%`} warn={101} danger={101} className="mt-2" />;
}

// Admin: move a guest to a different (non-clustered) Proxmox host. When both
// hosts mount the same NFS/CIFS storage the backend plans an "adopt" migration
// that re-references those disks instead of copying them. Started migrations
// keep running server-side — closing the modal is safe; the Assignments page
// banner keeps showing progress.
export default function MigrateVMModal({ vm, onClose, onDone }) {
  const running = vm.status === 'running';
  const isLxc = vm.type === 'lxc';
  const vmNode = routeNode(vm);
  const vmid = vm.vmid;

  const [nodes, setNodes] = useState(null);
  const [targetNode, setTargetNode] = useState('');
  const [storages, setStorages] = useState([]);
  const [storage, setStorage] = useState('');
  // Per-disk overrides on top of `storage`. A disk with no entry follows the
  // single target storage — picking a new one there clears the overrides so
  // "apply to all" stays literally true.
  const [diskStorages, setDiskStorages] = useState({});
  const [bridges, setBridges] = useState([]);
  const [bridge, setBridge] = useState('');
  const [plan, setPlan] = useState(null);
  const [fullCopy, setFullCopy] = useState(false);
  const [online, setOnline] = useState(running && !isLxc);
  const [deleteSource, setDeleteSource] = useState(true);
  const [error, setError] = useState('');
  const [loadingTarget, setLoadingTarget] = useState(false);
  const [starting, setStarting] = useState(false);
  const [migration, setMigration] = useState(null);
  // Set when the backend refuses because the running VM has a stale boot order
  // that can't be corrected live; drives the one-click resolution panel.
  const [bootIssue, setBootIssue] = useState(null);
  const [preparing, setPreparing] = useState('');
  const [info, setInfo] = useState('');
  const pollRef = useRef(null);

  useEffect(() => {
    api.get('/provision/nodes')
      .then((r) => {
        const eligible = r.data.filter((n) => n.hostId !== vm.hostId && n.status === 'online');
        setNodes(eligible);
        if (eligible.length === 1) setTargetNode(eligible[0].nodeRef);
      })
      .catch((e) => setError(e.response?.data?.error || 'The other hosts could not be loaded. Close this and try again.'));
  }, [vm.hostId]);

  useEffect(() => {
    if (!targetNode) return;
    setLoadingTarget(true);
    setStorage('');
    setDiskStorages({});
    setBridge('');
    setPlan(null);
    const wanted = isLxc ? 'rootdir' : 'images';
    Promise.all([
      api.get(`/provision/nodes/${encodeURIComponent(targetNode)}/storages`),
      api.get(`/provision/nodes/${encodeURIComponent(targetNode)}/networks`),
      api.get(`/migrate/plan/${encodeURIComponent(vmNode)}/${vmid}?target=${encodeURIComponent(targetNode)}`),
    ])
      .then(([s, n, p]) => {
        const usable = s.data.filter((st) => st.content?.includes(wanted));
        setStorages(usable);
        setPlan(p.data);
        // Adopt mode: default boot disks onto the target's first non-shared
        // storage (mirrors "SSD boot disk on the host, data on NFS")
        const sharedIds = new Set((p.data.sharedStorages || []).map((x) => x.targetId));
        const firstLocal = usable.find((st) => !sharedIds.has(st.storage));
        if (p.data.mode === 'adopt') setStorage(firstLocal?.storage || '');
        else if (usable.length > 0) setStorage(usable[0].storage);
        setBridges(n.data);
        const defaultBridge = n.data.find((b) => b.iface === 'vmbr0') || n.data[0];
        if (defaultBridge) setBridge(defaultBridge.iface);
        setError('');
      })
      .catch((e) => setError(e.response?.data?.error || 'The other host could not be read. Choose another one, or try again later.'))
      .finally(() => setLoadingTarget(false));
  }, [targetNode, isLxc, vmNode, vmid]);

  useEffect(() => () => clearInterval(pollRef.current), []);

  const poll = (id) => {
    pollRef.current = setInterval(async () => {
      try {
        const { data } = await api.get(`/migrate/${id}`);
        setMigration(data);
        if (data.status !== 'running') {
          clearInterval(pollRef.current);
          onDone?.();
        }
      } catch { /* keep polling */ }
    }, 4000);
  };

  const effectiveMode = plan && !fullCopy ? plan.mode : 'remote_migrate';
  const adopt = effectiveMode === 'adopt';
  const blockedByRunning = adopt && running;

  // Disks whose destination is actually up to the user. A full copy places
  // every data volume; adopt only places the ones that were local to begin
  // with — the shared ones are adopted where they already live.
  const placeableDisks = (plan?.disks || []).filter((d) => (
    adopt ? d.action === 'copy' : d.action === 'copy' || d.action === 'remount'
  ));
  const diskTarget = (key) => (key in diskStorages ? diskStorages[key] : storage);
  const setDiskTarget = (key, value) => setDiskStorages((prev) => ({ ...prev, [key]: value }));

  // Proxmox maps a source STORAGE to a target storage during a cross-host copy,
  // so disks that share one travel together — sending them to different pools
  // means the copy puts them in one and the backend moves the rest afterwards.
  // Adopt is unaffected: it moves each disk itself and can simply obey.
  const splitSources = adopt ? [] : [...placeableDisks.reduce((acc, d) => {
    if (!d.storage) return acc;
    acc.set(d.storage, (acc.get(d.storage) || new Set()).add(diskTarget(d.key)));
    return acc;
  }, new Map())].filter(([, targets]) => targets.size > 1).map(([source]) => source);
  // A container's volumes cannot be moved after the copy (pct move-volume needs
  // it stopped, and rootfs cannot move at all), so that second pass is
  // QEMU-only and the split has to be refused for an LXC.
  const splitBlocked = !adopt && isLxc && splitSources.length > 0;

  // A full copy streams every volume to its target storage, and a storage that
  // can't import the source's format only fails once the guest is already
  // stopped. The backend refuses it too — this just says so before the click.
  // Adopt never streams, so the verdict doesn't apply there.
  const chosenStorages = [...new Set([storage, ...placeableDisks.map((d) => diskTarget(d.key))])].filter(Boolean);
  const storageIssue = adopt
    ? null
    : (plan?.storageCompatibility || []).find((c) => chosenStorages.includes(c.storage) && c.severity === 'error');
  const missingDiskTarget = !adopt && placeableDisks.some((d) => !diskTarget(d.key));

  const submitMigration = async (onlineOverride) => {
    const { data } = await api.post(`/migrate/${encodeURIComponent(routeNode(vm))}/${vm.vmid}`, {
      targetNode,
      targetStorage: storage || undefined,
      // Explicit per disk rather than relying on the fallback, so what the
      // modal shows is exactly what the backend plans. An empty value is a
      // real answer in adopt mode ("keep this one on shared storage") and is
      // sent as such.
      diskStorages: Object.fromEntries(placeableDisks.map((d) => [d.key, diskTarget(d.key)])),
      targetBridge: bridge,
      online: onlineOverride === undefined ? online : onlineOverride,
      deleteSource,
      fullCopy,
    });
    setMigration({ id: data.id, mode: data.mode, status: 'running', status_detail: '', steps: [] });
    poll(data.id);
  };

  const start = async () => {
    setStarting(true);
    setError('');
    setBootIssue(null);
    try {
      await submitMigration();
    } catch (e) {
      const d = e.response?.data;
      if (d?.code === 'stale_boot_order') setBootIssue(d);
      else setError(d?.error || 'Could not start the migration. Try again.');
    } finally {
      setStarting(false);
    }
  };

  const waitForStatus = async (want, tries) => {
    for (let i = 0; i < tries; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const { data } = await api.get(`/vms/${encodeURIComponent(routeNode(vm))}/${vm.vmid}/status`);
        if (data.status === want) return true;
      } catch { /* keep polling */ }
    }
    return false;
  };

  const powerAction = (action) =>
    api.post(`/vms/${encodeURIComponent(routeNode(vm))}/${vm.vmid}/action`, { action });

  // Stop the VM, then migrate offline — the backend corrects the stale boot
  // order automatically once the VM isn't running.
  const stopAndMigrate = async () => {
    setPreparing('stop');
    setError('');
    try {
      await powerAction('stop');
      if (!(await waitForStatus('stopped', 40))) {
        setError('The VM did not stop in time. Look at it and try again.');
        return;
      }
      setBootIssue(null);
      await submitMigration(false);
    } catch (e) {
      setError(e.response?.data?.error || 'Could not stop the VM. Try again.');
    } finally {
      setPreparing('');
    }
  };

  // Reboot to apply the pending boot-order fix to the active config; the user
  // then starts a live migration once the VM is back up.
  const rebootToFix = async () => {
    setPreparing('reboot');
    setError('');
    try {
      await powerAction('reboot');
      setBootIssue(null);
      setError('');
      // A soft heads-up rather than blocking — the VM reboots in the background.
      setInfo('The VM is rebooting. Start the migration once it runs again.');
    } catch (e) {
      setError(e.response?.data?.error || 'Could not reboot the VM. Try again.');
    } finally {
      setPreparing('');
    }
  };

  const targetHostName = nodes?.find((n) => n.nodeRef === targetNode)?.hostName || '';
  const showProgress = migration?.status === 'running' && typeof migration.progress === 'number';

  const name = vm.name || `VM ${vm.vmid}`;
  const targetName = migration?.targetHostName || targetHostName || 'the other host';
  const pickDisks = (patch) => { patch(); setDiskStorages({}); };

  if (migration) {
    const steps = migration.steps || [];
    return (
      <Modal title={`Migrate ${name}`} onClose={onClose} size="lg" actions={<Button onClick={onClose}>Close</Button>}>
        {migration.status === 'running' && (
          <Callout role="status" title={`${name} is on its way to ${targetName}`}>
            You can close this window: it goes on, and Assignments shows how far it is.{migration.mode === 'adopt' && ' Disks on shared storage stay where they are.'}
          </Callout>
        )}
        {migration.status === 'ok' && (
          <Callout role="status" tone="ok" title={`${name} is on ${targetName} now`}>
            The portal follows it there.
            {migration.status_detail && <p className="mt-2 select-text break-words font-mono text-xs text-gray-100">{migration.status_detail}</p>}
          </Callout>
        )}
        {migration.status === 'error' && (
          <Callout role="alert" tone="danger" title="The migration failed">
            <p>{migration.status_detail || 'Proxmox gave no reason.'}</p>
            <p>The log of the task in Proxmox says more.</p>
          </Callout>
        )}
        {steps.length > 0 && (
          <Rows>
            {steps.map((step) => {
              const [tone, label] = STEPS[step.status] || STEPS.pending;
              return (
                <div key={step.key} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <span className={`min-w-0 break-words text-[13px] ${step.status === 'pending' || step.status === 'skipped' ? 'text-gray-400' : 'text-gray-100'}`}>{step.label}</span>
                    <Status tone={tone}>{label}</Status>
                  </div>
                  {step.note && <p className="mt-0.5 break-words font-mono text-xs text-gray-400">{step.note}</p>}
                  {showProgress && step.status === 'active' && <TransferProgress percent={migration.progress} detail={migration.progress_detail} />}
                </div>
              );
            })}
          </Rows>
        )}
        {showProgress && steps.length === 0 && <TransferProgress percent={migration.progress} detail={migration.progress_detail} />}
      </Modal>
    );
  }

  // Next to the buttons: the form can be longer than the window.
  const answer = (info || error) && <div className="w-full space-y-2 pb-1">{info && <Callout role="status">{info}</Callout>}<ErrorCallout error={error} /></div>;

  if (bootIssue) {
    return (
      <Modal title={`Migrate ${name}`} onClose={onClose} size="lg" actions={<>
        {answer}
        <Button onClick={onClose}>Cancel</Button>
        <Button onClick={stopAndMigrate} busy={preparing === 'stop'} disabled={!!preparing}>Stop it and migrate now</Button>
        <Button kind="primary" onClick={rebootToFix} busy={preparing === 'reboot'} disabled={!!preparing}>Reboot it first</Button>
      </>}>
        <Callout tone="warning" role="alert" title="The VM has to start once more before it can move">
          Its boot order names a device that no longer exists (<span className="font-mono">{bootIssue.boot}</span>), and the other host refuses that. Proxmox corrects it to <span className="font-mono">{bootIssue.fixedBoot}</span> the next time the VM starts.
        </Callout>
        <dl className="space-y-3 text-sm text-gray-400">
          <div><dt className="font-medium text-gray-100">Reboot it first</dt><dd>It is away for a moment. Then you start the migration again, and it keeps running while it is copied.</dd></div>
          <div><dt className="font-medium text-gray-100">Stop it and migrate now</dt><dd>The power is cut, and the VM is off until the copy is done.</dd></div>
        </dl>
      </Modal>
    );
  }

  return (
    <Modal
      title={`Migrate ${name}`} onClose={onClose} size="lg"
      actions={<>
        {answer}
        <Button onClick={onClose}>Cancel</Button>
        <Button
          kind="primary" onClick={start} busy={starting}
          disabled={loadingTarget || !targetNode || !bridge || blockedByRunning || !!storageIssue || splitBlocked || missingDiskTarget || (!adopt && !storage)}
        >
          Start migration
        </Button>
      </>}
    >
      <p className="text-sm text-gray-400">Moves the VM to another Proxmox host. Its owner, SSH settings and templates go with it.</p>
      {nodes?.length === 0 ? (
        <Callout tone="warning" title="There is no other host to migrate to">Another Proxmox host has to be online and known to the portal. You add one under <TextLink to="/admin/hosts">Proxmox hosts</TextLink>.</Callout>
      ) : (
        <Field label="Migrate to" hint={`It is on ${[vm.hostName, displayNode(vm.node)].filter(Boolean).join(' / ')} now.`}>
          <Select value={targetNode} onChange={(event) => setTargetNode(event.target.value)}>
            <option value="">{nodes ? 'Choose a host' : 'Loading the hosts…'}</option>
            {nodes?.map((node) => <option key={node.nodeRef} value={node.nodeRef}>{node.hostName} / {node.node}</option>)}
          </Select>
        </Field>
      )}

      {loadingTarget && <Loading label="Looking at the disks and the target…" rows={2} />}
      {plan && !loadingTarget && <>
        {blockedByRunning && <Callout tone="warning" title="Stop the VM first">Its disks are on storage that both hosts use. They are handed over while it is off.</Callout>}

        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field label={adopt ? 'Storage for the other disks' : 'Storage'} hint={placeableDisks.length > 1 ? 'For every disk. You can choose another one for each below.' : 'Where its disks go.'} error={storageIssue?.reason}>
            <Select value={storage} onChange={(event) => pickDisks(() => setStorage(event.target.value))}>
              {adopt ? <option value="">Keep everything on shared storage</option> : !storages.length && <option value="">None that takes disks</option>}
              {storages.map((item) => <option key={item.storage} value={item.storage}>{item.storage} ({((item.avail || 0) / 1024 ** 3).toFixed(0)} GB free)</option>)}
            </Select>
          </Field>
          <Field label="Network bridge" hint="The networks of the VM stay the same.">
            <Select value={bridge} onChange={(event) => setBridge(event.target.value)}>
              {bridges.map((item) => <option key={item.iface} value={item.iface}>{item.iface}{item.comments ? ` (${item.comments})` : ''}</option>)}
            </Select>
          </Field>
        </div>

        {plan?.disks?.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-gray-100">Disks</h3>
            <Rows>
              {plan.disks.map((disk) => {
                const action = fullCopy && disk.action === 'remount' ? 'copy' : disk.action;
                return (
                  <Row key={disk.key} title={<span className="font-mono">{disk.key}</span>} about={<span className="font-mono">{[disk.storage, disk.sizeGb && diskSize(disk.sizeGb)].filter(Boolean).join(', ')}</span>}>
                    <Tag tone={action === 'detach' ? 'warning' : undefined}>{DISK_ACTIONS[action] || DISK_ACTIONS.copy}</Tag>
                    {placeableDisks.some((item) => item.key === disk.key) && (
                      <span className="w-44">
                        <Select aria-label={`Target storage for ${disk.key}`} value={diskTarget(disk.key)} onChange={(event) => setDiskTarget(disk.key, event.target.value)}>
                          {adopt && <option value="">on shared storage</option>}
                          {storages.map((item) => <option key={item.storage} value={item.storage}>{item.storage}</option>)}
                        </Select>
                      </span>
                    )}
                  </Row>
                );
              })}
            </Rows>
            {adopt && <p className="text-xs text-gray-400">Both hosts use {plan.sharedStorages.map((item) => item.sourceId).join(', ')}, so the disks there stay in place and are not copied.</p>}
            {splitSources.length > 0 && (splitBlocked
              ? <ErrorCallout error={{ title: 'These disks have to go to the same storage', detail: `Proxmox copies everything on ${splitSources.join(', ')} to one storage, and the disks of a container cannot be moved afterwards.` }} />
              : <Callout tone="warning" title="One more step at the end">Proxmox copies everything on {splitSources.join(', ')} to one storage. The smaller disks are moved to theirs after the copy.</Callout>)}
            {plan.warnings?.map((warning) => <Callout key={warning} tone="warning">{warning}</Callout>)}
          </div>
        )}

        <div className="space-y-3">
          {plan?.mode === 'adopt' && (
            // Flipping this changes which disks are placeable at all, so
            // the per-disk picks start over from the single target.
            <Checkbox label="Copy every disk instead" hint="Over the network, which takes longer. Only useful when the disks should leave the shared storage." checked={fullCopy} onChange={(event) => pickDisks(() => setFullCopy(event.target.checked))} />
          )}
          {!adopt && !isLxc && running && (
            <Checkbox label="Keep it running" hint="Needs processors that are alike on both hosts. If they differ a lot, leave this off and stop the VM first." checked={online} onChange={(event) => setOnline(event.target.checked)} />
          )}
          {!adopt && (
            <Checkbox label="Delete the old VM afterwards" hint="Only after it has arrived. Without this, a stopped copy stays on the old host. The portal uses the new one either way." checked={deleteSource} onChange={(event) => setDeleteSource(event.target.checked)} />
          )}
        </div>
        {isLxc && running && <Callout tone="warning" title="The container is off while it moves">A container cannot be moved while it runs. It is stopped, copied and started again on the other host.</Callout>}
        {adopt && <Callout title="The old configuration stays behind">Proxmox cannot forget a VM without destroying its disks. What stays on the old host is stopped and protected, and at the end you learn how to remove it.</Callout>}
      </>}
    </Modal>
  );
}
