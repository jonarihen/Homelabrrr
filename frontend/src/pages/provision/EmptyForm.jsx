import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import Field, { Select } from '../../components/Field.jsx';
import { Panel, Section } from '../../components/sections.jsx';
import { normalizeApiError } from '../../utils/apiError.js';
import { displayNode, routeNode } from '../../utils/nodeRef.js';
import { Finish, formLook, LastThings, NameAndSize, Network, Owner, StartFrom } from './fields.jsx';

const SYSTEMS = { l26: 'Linux', l24: 'Linux 2.4', win11: 'Windows 11, Server 2022', win10: 'Windows 10, Server 2016 and 2019', win8: 'Windows 8, Server 2012', win7: 'Windows 7, Server 2008', other: 'Something else' };
const FIRMWARE = { seabios: 'SeaBIOS (legacy)', ovmf: 'OVMF (UEFI)' };
const CONTROLLERS = { 'virtio-scsi-single': 'VirtIO SCSI single', 'virtio-scsi-pci': 'VirtIO SCSI', lsi: 'LSI 53C895A', megasas: 'MegaRAID SAS' };
const options = (list) => Object.entries(list).map(([value, label]) => <option key={value} value={value}>{label}</option>);
const EMPTY = {
  node: '', name: '', cores: 2, memory: 2, disk: 20, storage: '', iso: '', bridge: 'vmbr0',
  ostype: 'l26', bios: 'seabios', scsihw: 'virtio-scsi-single', description: '', assignTo: '', vlanTag: '',
};

/** An empty VM, installed by hand from an ISO. */
export default function EmptyForm({ ways, mine, quota, onStarted }) {
  const { isAdmin, vlans, users } = mine;
  const [nodes, setNodes] = useState([]);
  const [maintenance, setMaintenance] = useState([]);
  const [storages, setStorages] = useState([]);
  const [isos, setIsos] = useState([]);
  const [bridges, setBridges] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const put = useCallback((patch) => setForm((old) => ({ ...old, ...patch })), []);
  const set = (key) => (e) => put({ [key]: e.target.value });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // A node that is being emptied for maintenance takes no new VM, and says why.
  const inMaintenance = (node, list = maintenance) => list.find((m) => m.nodeRef === routeNode(node) || m.node === displayNode(node.node));
  useEffect(() => {
    Promise.allSettled([api.get('/provision/nodes'), api.get('/portal/status')]).then(([found, status]) => {
      if (found.status === 'rejected') { setError(normalizeApiError(found.reason, 'The hosts could not be loaded. Reload the page to try again.')); return; }
      const list = status.value?.data?.maintenance || [];
      setNodes(found.value.data);
      setMaintenance(list);
      const first = found.value.data.find((node) => !inMaintenance(node, list));
      if (first) put({ node: routeNode(first) });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);

  useEffect(() => {
    if (!form.node) return;
    api.get(`/provision/nodes/${form.node}/storages`).then((r) => {
      setStorages(r.data);
      const usable = r.data.filter((entry) => entry.content?.includes('images'));
      setForm((old) => (usable.some((entry) => entry.storage === old.storage) ? old : { ...old, storage: (usable.find((entry) => entry.storage === 'local-lvm') || usable[0])?.storage || '' }));
    }).catch(() => {});
    // Only administrators may read the networks of a host, or choose a bridge.
    if (isAdmin) {
      api.get(`/provision/nodes/${form.node}/networks`).then((r) => {
        setBridges(r.data);
        if (r.data.length > 0) setForm((old) => (r.data.some((b) => b.iface === old.bridge) ? old : { ...old, bridge: r.data[0].iface }));
      }).catch(() => {});
    }
  }, [form.node, isAdmin]);

  const isoStorage = storages.find((entry) => entry.content?.includes('iso'))?.storage;
  useEffect(() => {
    setIsos([]);
    if (form.node && isoStorage) api.get(`/provision/nodes/${form.node}/isos/${isoStorage}`).then((r) => setIsos(r.data)).catch(() => {});
  }, [form.node, isoStorage]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const { memory, disk, ...rest } = form;
      const r = await api.post('/provision/create', { ...rest, memoryGb: parseFloat(memory), diskSize: `${disk}G`, assignTo: form.assignTo || undefined, vlanTag: form.vlanTag || undefined });
      onStarted({ id: r.data.id, nodeRef: routeNode(r.data), vmid: r.data.vmid, name: form.name });
    } catch (err) {
      setError(normalizeApiError(err, 'The VM could not be created. Try again.'));
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className={formLook}>
      <StartFrom ways={ways} about="An empty VM that you install yourself, over VNC.">
        <Panel className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Host">
              <Select value={form.node} onChange={(e) => put({ node: e.target.value, iso: '' })} required>
                <option value="" disabled>Choose a host</option>
                {nodes.map((node) => {
                  const m = inMaintenance(node);
                  return <option key={routeNode(node)} value={routeNode(node)} disabled={!!m}>{displayNode(node.node)}{node.hostName ? ` (${node.hostName})` : ''}{m ? `, in maintenance${m.untilLabel ? ` until about ${m.untilLabel}` : ''}${m.reason ? `: ${m.reason}` : ''}` : ''}</option>;
                })}
              </Select>
            </Field>
            <Field label="Installer (ISO)" optional>
              <Select value={form.iso} onChange={set('iso')}>
                <option value="">None</option>
                {isos.map((iso) => <option key={iso.volid} value={iso.volid}>{iso.volid.split('/').pop()}</option>)}
              </Select>
            </Field>
            <Field label="Operating system"><Select value={form.ostype} onChange={set('ostype')}>{options(SYSTEMS)}</Select></Field>
          </div>
          <details>
            <summary className="w-fit cursor-pointer text-[13px] text-gray-400 hover:text-gray-100">Firmware and disk controller</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field label="Firmware"><Select value={form.bios} onChange={set('bios')}>{options(FIRMWARE)}</Select></Field>
              <Field label="Disk controller"><Select value={form.scsihw} onChange={set('scsihw')}>{options(CONTROLLERS)}</Select></Field>
            </div>
          </details>
        </Panel>
      </StartFrom>
      <NameAndSize form={form} put={put} maxCores={128} />
      <Section title="Where it is kept">
        <Panel className="grid gap-4 sm:grid-cols-2">
          <Field label="Storage for the disk">
            <Select value={form.storage} onChange={set('storage')}>
              <option value="" disabled>Choose a storage</option>
              {storages.filter((entry) => entry.content?.includes('images')).map((entry) => <option key={entry.storage} value={entry.storage}>{entry.storage} ({entry.type})</option>)}
            </Select>
          </Field>
          {isAdmin && <Owner form={form} put={put} users={users} />}
        </Panel>
      </Section>
      <Network form={form} put={put} vlans={vlans} isAdmin={isAdmin} bridges={bridges} />
      <LastThings form={form} put={put} lease={quota?.lease} />
      <Finish quota={quota} form={form} error={error} missing={form.node ? '' : 'Choose a host first.'} busy={busy} />
    </form>
  );
}
