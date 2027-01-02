import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import PrereqCallout from '../../components/PrereqCallout.jsx';
import { Panel, Section } from '../../components/sections.jsx';
import { normalizeApiError } from '../../utils/apiError.js';
import { imageDefaultUser } from '../../utils/cloudInitCredentials.js';
import { routeNode } from '../../utils/nodeRef.js';
import { size } from '../../utils/size.js';
import { cloudInitBody, Finish, formLook, hostLabel, IpAddress, LastThings, NameAndSize, Network, NO_CLOUD_INIT, noLogin, Owner, SignIn, StartFrom, useList } from './fields.jsx';

const EMPTY = { name: '', cores: 2, memory: 2, disk: 20, storage: '', bridge: 'vmbr0', description: '', assignTo: '', vlanTag: '', start: true };

/** A VM from a cloud image: a system that is installed already and sets itself up. */
export default function ImageForm({ ways, mine, quota, onStarted }) {
  const { user, isAdmin, vlans, users, keys, setKeys } = mine;
  const source = useList('/provision/images');
  const [image, setImage] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const put = useCallback((patch) => setForm((old) => ({ ...old, ...patch })), []);
  const [ci, setCi] = useState(NO_CLOUD_INIT);
  // The host for administrators: that of the image, or another one that reaches
  // its storage (image.deployTargets). For everybody else the backend picks the
  // least busy host with room, and the storage with it.
  const [host, setHost] = useState('');
  const [storages, setStorages] = useState([]);
  const [bridges, setBridges] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const choose = (next) => { setImage(next); setHost(next.nodeRef); };
  // Administrators see an image once per host that has it, others once.
  const images = !source.list || isAdmin ? source.list : [...new Map(source.list.map((entry) => [entry.url || entry.id, entry])).values()];
  const only = images?.length === 1 ? images[0] : null;
  useEffect(() => { if (only) choose(only); }, [only]);

  useEffect(() => {
    if (!image || !host || !isAdmin) return;
    api.get(`/provision/nodes/${host}/storages`).then((r) => {
      const usable = r.data.filter((entry) => entry.content?.includes('images'));
      const has = (name) => usable.find((entry) => entry.storage === name)?.storage;
      setStorages(usable);
      // The pools have other names on every host, so the default of this host comes first.
      put({ storage: has(image.deployTargets?.find((target) => target.nodeRef === host)?.defaultStorage) || has(image.default_storage) || has('local-lvm') || usable[0]?.storage || '' });
    }).catch(() => setStorages([]));
    api.get(`/provision/nodes/${host}/networks`).then((r) => {
      setBridges(r.data);
      if (r.data.length > 0 && !r.data.some((b) => b.iface === 'vmbr0')) put({ bridge: r.data[0].iface });
    }).catch(() => setBridges([]));
  }, [image, host, isAdmin, put]);

  const locked = image && noLogin(ci, keys) && !ci.allowNoLogin;
  const missing = !image ? 'Choose an image first.' : locked ? 'Set a password or choose an SSH key first.' : isAdmin && !form.storage ? 'Choose a storage first.' : '';

  const submit = async (event) => {
    event.preventDefault();
    if (missing) return;
    setBusy(true); setError(null);
    try {
      const r = await api.post('/provision/from-image', {
        imageId: image.id,
        name: form.name,
        cores: parseInt(form.cores, 10),
        memoryGb: parseFloat(form.memory),
        diskGb: parseInt(form.disk, 10),
        storage: isAdmin ? form.storage : undefined,
        targetNode: isAdmin ? host : undefined,
        bridge: form.bridge,
        description: form.description,
        assignTo: form.assignTo || undefined,
        vlanTag: form.vlanTag || undefined,
        start: form.start,
        ...cloudInitBody(ci, imageDefaultUser(image)),
      });
      onStarted({ id: r.data.id, nodeRef: routeNode(r.data), vmid: r.data.vmid, name: form.name });
    } catch (err) {
      setError(normalizeApiError(err, 'The VM could not be created. Try again.'));
    } finally { setBusy(false); }
  };

  const none = images?.length === 0 && (
    <PrereqCallout
      title="There is no cloud image yet"
      detail="It has to be downloaded to a Proxmox storage first. Only images that are complete show up here."
      to={isAdmin || user?.permissions?.canManageTemplates ? '/admin/templates' : undefined}
      actionLabel="Add a cloud image"
      ask={{ kind: 'other', wanted: { subject: 'A cloud image to create VMs from' }, label: 'Ask for an image' }}
    />
  );

  return (
    <form onSubmit={submit} className={formLook}>
      <StartFrom
        ways={ways} about="A system that is ready to use and sets itself up. The quickest way." source={source} failed="The cloud images could not be loaded."
        chosen={image} onChoose={choose}
        choices={images?.map((item) => ({ item, name: item.name, facts: [isAdmin && hostLabel(item), isAdmin && item.storage, item.size && size(item.size)].filter(Boolean).join(', ') }))}
      >{none}</StartFrom>
      {image && <>
        <NameAndSize form={form} put={put} minDisk={5} about={isAdmin ? undefined : 'It runs on the least busy host with room for it. The portal picks it.'} />
        {isAdmin && (
          <Section title="Where it runs">
            <Panel className="grid gap-4 sm:grid-cols-2">
              {image.deployTargets?.length > 1 && (
                <Field label="Host" hint="All of them reach the storage of this image.">
                  <Select value={host} onChange={(e) => setHost(e.target.value)}>{image.deployTargets.map((target) => <option key={target.nodeRef} value={target.nodeRef}>{hostLabel(target)}</option>)}</Select>
                </Field>
              )}
              <Field label="Storage for the disk">
                {storages.length > 0 ? (
                  <Select value={form.storage} onChange={(e) => put({ storage: e.target.value })} required>
                    <option value="" disabled>Choose a storage</option>
                    {storages.map((entry) => <option key={entry.storage} value={entry.storage}>{entry.storage} ({entry.type})</option>)}
                  </Select>
                ) : <Input value={form.storage} onChange={(e) => put({ storage: e.target.value })} placeholder="local-lvm" required />}
              </Field>
              <Owner form={form} put={put} users={users} />
            </Panel>
          </Section>
        )}
        <Network form={form} put={put} vlans={vlans} isAdmin={isAdmin} bridges={bridges}><IpAddress ci={ci} setCi={setCi} /></Network>
        <SignIn ci={ci} setCi={setCi} keys={keys} onKeys={setKeys} forOther={!!form.assignTo && Number(form.assignTo) !== user?.id} defaultUser={imageDefaultUser(image)} />
        <LastThings form={form} put={put} lease={quota?.lease}>
          <Checkbox label="Start the VM when it is ready" checked={form.start} onChange={(e) => put({ start: e.target.checked })} />
        </LastThings>
      </>}
      {!none && <Finish quota={quota} form={image && form} error={error} missing={missing} busy={busy} />}
    </form>
  );
}
