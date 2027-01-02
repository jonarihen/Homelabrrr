import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import Field, { Input, Select } from '../../components/Field.jsx';
import PrereqCallout from '../../components/PrereqCallout.jsx';
import { Panel, Section } from '../../components/sections.jsx';
import { normalizeApiError } from '../../utils/apiError.js';
import { imageDefaultUser } from '../../utils/cloudInitCredentials.js';
import { routeNode } from '../../utils/nodeRef.js';
import { cloudInitBody, Finish, formLook, hostLabel, IpAddress, LastThings, NameAndSize, Network, NO_CLOUD_INIT, noLogin, Owner, SignIn, StartFrom, useList } from './fields.jsx';

const EMPTY = { name: '', cores: '', memory: '', disk: '', storage: '', description: '', assignTo: '', vlanTag: '' };
const inGb = (mb) => Math.round(mb / 1024 * 10) / 10;

/** A VM that is a copy of one an administrator prepared. */
export default function TemplateForm({ ways, mine, quota, onStarted }) {
  const { user, isAdmin, vlans, users, keys, setKeys } = mine;
  const source = useList('/provision/templates');
  const [template, setTemplate] = useState(null);
  const [storages, setStorages] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const put = useCallback((patch) => setForm((old) => ({ ...old, ...patch })), []);
  const [ci, setCi] = useState(NO_CLOUD_INIT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Its size and storage come with it. What was typed stays.
  const choose = useCallback((next) => {
    setTemplate(next);
    put({ cores: next.default_cores, memory: inGb(next.default_memory), disk: next.default_disk_gb, storage: next.default_storage });
  }, [put]);
  const only = source.list?.length === 1 ? source.list[0] : null;
  useEffect(() => { if (only) choose(only); }, [only, choose]);

  useEffect(() => {
    if (!template) return;
    api.get(`/provision/nodes/${routeNode(template)}/storages`).then((r) => setStorages(r.data)).catch(() => setStorages([]));
  }, [template]);

  // Only a template with cloud-init needs to be told who can sign in. Others bring it.
  const cloudInit = !!template?.cloud_init;
  const locked = cloudInit && noLogin(ci, keys) && !ci.allowNoLogin;
  const missing = !template ? 'Choose a template first.' : locked ? 'Set a password or choose an SSH key first.' : '';

  const submit = async (event) => {
    event.preventDefault();
    if (missing) return;
    setBusy(true); setError(null);
    try {
      const r = await api.post('/provision/clone', {
        templateId: template.id,
        name: form.name,
        cores: parseInt(form.cores, 10),
        memoryGb: parseFloat(form.memory),
        diskGb: parseInt(form.disk, 10),
        storage: form.storage,
        description: form.description,
        assignTo: form.assignTo || undefined,
        vlanTag: form.vlanTag || undefined,
        ...(cloudInit ? cloudInitBody(ci) : {}),
      });
      onStarted({ id: r.data.id, nodeRef: routeNode(r.data), vmid: r.data.vmid, name: form.name });
    } catch (err) {
      setError(normalizeApiError(err, 'The VM could not be created. Try again.'));
    } finally { setBusy(false); }
  };

  const none = source.list?.length === 0 && (
    <PrereqCallout
      title="There is no template yet"
      detail="A template in Proxmox shows up here once it is added to the portal and switched on."
      to={isAdmin || user?.permissions?.canManageTemplates ? '/admin/templates' : undefined}
      actionLabel="Add a template"
      ask={{ kind: 'other', wanted: { subject: 'A template to create VMs from' }, label: 'Ask for a template' }}
    />
  );
  const usable = storages.filter((entry) => entry.content?.includes('images'));

  return (
    <form onSubmit={submit} className={formLook}>
      <StartFrom
        ways={ways} about="A copy of a VM that an administrator prepared." source={source} failed="The templates could not be loaded." chosen={template} onChoose={choose}
        choices={source.list?.map((item) => ({ item, name: item.name, facts: <>
          {item.description && <span className="block">{item.description}</span>}
          {item.default_cores} {item.default_cores === 1 ? 'core' : 'cores'}, {inGb(item.default_memory)} GB memory, {item.default_disk_gb} GB disk{isAdmin && `, on ${hostLabel(item)}`}
        </> }))}
      >{none}</StartFrom>
      {template && <>
        <NameAndSize form={form} put={put} />
        <Section title="Where it runs">
          <Panel className="grid gap-4 sm:grid-cols-2">
            <Field label="Storage for the disk">
              {storages.length > 0 ? (
                <Select value={form.storage} onChange={(e) => put({ storage: e.target.value })}>
                  {form.storage && !usable.some((entry) => entry.storage === form.storage) && <option value={form.storage}>{form.storage}</option>}
                  {usable.map((entry) => <option key={entry.storage} value={entry.storage}>{entry.storage} ({entry.type})</option>)}
                </Select>
              ) : <Input value={form.storage} onChange={(e) => put({ storage: e.target.value })} placeholder="local-lvm" />}
            </Field>
            {isAdmin && <Owner form={form} put={put} users={users} />}
          </Panel>
        </Section>
        <Network form={form} put={put} vlans={vlans} isAdmin={isAdmin}>{cloudInit && <IpAddress ci={ci} setCi={setCi} />}</Network>
        {cloudInit && <SignIn ci={ci} setCi={setCi} keys={keys} onKeys={setKeys} forOther={!!form.assignTo && Number(form.assignTo) !== user?.id} defaultUser={imageDefaultUser(template)} />}
        <LastThings form={form} put={put} lease={quota?.lease} />
      </>}
      {!none && <Finish quota={quota} form={template && form} error={error} missing={missing} busy={busy} />}
    </form>
  );
}
