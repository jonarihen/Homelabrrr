import { useEffect, useState } from 'react';
import api from '../../../api.js';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Checkbox, FieldGroup, Input, Select } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button } from '../../../components/sections.jsx';

const EMPTY = {
  name: '', host: '', port: 443, apiKey: '', vdom: 'lab', parentInterface: 'fortilink', wanInterface: 'wan1', vlanRangeStart: 1001, vlanRangeEnd: 1999,
  labVdomLink: 'lab-root0', rootVdom: 'root', rootVdomLink: 'lab-root1', routeGateway: '10.255.254.2', trunkSwitchSerial: '', trunkSwitchPort: '', verifyTls: true,
};
const formOf = (fw) => (!fw ? EMPTY : {
  name: fw.name, host: fw.host, port: fw.port, apiKey: '', vdom: fw.vdom, parentInterface: fw.parent_interface, wanInterface: fw.wan_interface,
  vlanRangeStart: fw.vlan_range_start || 1001, vlanRangeEnd: fw.vlan_range_end || 1999, labVdomLink: fw.lab_vdom_link || 'lab-root0', rootVdom: fw.root_vdom || 'root',
  rootVdomLink: fw.root_vdom_link || 'lab-root1', routeGateway: fw.route_gateway || '10.255.254.2', trunkSwitchSerial: fw.trunk_switch_serial || '',
  trunkSwitchPort: fw.trunk_switch_port || '', verifyTls: fw.verify_tls !== false,
});

/** Add a FortiGate, or change `firewall`. */
export default function FirewallFormModal({ firewall, onClose, onSaved }) {
  const [form, setForm] = useState(() => formOf(firewall));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [switches, setSwitches] = useState([]);
  const [switchesLoading, setSwitchesLoading] = useState(false);
  const id = firewall?.id;
  const set = (values) => setForm((old) => ({ ...old, ...values }));
  const text = (key) => ({ value: form[key], onChange: (e) => set({ [key]: e.target.value }) });
  const number = (key, fallback) => ({ type: 'number', value: form[key], onChange: (e) => set({ [key]: parseInt(e.target.value, 10) || fallback }) });

  const loadSwitches = () => {
    setSwitchesLoading(true);
    api.get(`/admin/firewalls/${id}/switches`).then((r) => setSwitches(r.data || [])).catch((err) => {
      console.error('Failed to load switches:', err.response?.data?.error || err.message);
      setSwitches([]);
    }).finally(() => setSwitchesLoading(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the form opens
  useEffect(() => { if (id) loadSwitches(); }, [id]);

  const save = async () => {
    setSaving(true); setError('');
    try {
      if (id) await api.put(`/admin/firewalls/${id}`, form);
      else await api.post('/admin/firewalls', form);
      onSaved(form.name);
      onClose();
    } catch (e) {
      setError(e.response?.data?.error || 'The firewall could not be saved. Try again.');
    } finally { setSaving(false); }
  };

  const ports = switches.find((sw) => sw.name === form.trunkSwitchSerial)?.ports || [];
  // What is saved stays choosable when the switch does not report it.
  const known = (list, value) => (value && !list.some((item) => item.name === value) ? [{ name: value }, ...list] : list);

  return (
    <Modal
      title={firewall ? `Edit ${firewall.name}` : 'Add firewall'} size="lg" onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>{firewall ? 'Save changes' : 'Add firewall'}</Button></>}
    >
      <div className="space-y-6">
        <FieldGroup title="Connection">
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Name" className="sm:col-span-4"><Input required {...text('name')} placeholder="FortiGate 71G" /></Field>
            <Field label="Address" className="sm:col-span-3"><Input mono required {...text('host')} placeholder="192.168.1.1" /></Field>
            <Field label="Port"><Input mono {...number('port', 443)} /></Field>
            <Field
              label="API key" className="sm:col-span-4"
              hint={firewall ? 'Leave it empty to keep the one that is saved. A new address needs the key again.' : 'Made on the FortiGate under System, Administrators, REST API admin.'}
            ><Input type="password" autoComplete="off" required={!firewall} {...text('apiKey')} /></Field>
          </div>
          <Checkbox
            checked={form.verifyTls} onChange={(e) => set({ verifyTls: e.target.checked })}
            label="Check its certificate" hint="Leave this on, unless the firewall still uses a certificate that it made itself. Without the check, somebody in between could read the API key."
          />
        </FieldGroup>

        <FieldGroup title="Networks" about="Where the portal makes networks, and which tags it may use there.">
          <div className="grid gap-4 sm:grid-cols-6">
            <Field label="Virtual firewall (VDOM)" className="sm:col-span-2"><Input mono required {...text('vdom')} placeholder="lab" /></Field>
            <Field label="Interface of the networks" className="sm:col-span-2"><Input mono required {...text('parentInterface')} placeholder="fortilink" /></Field>
            <Field label="Interface to the internet" className="sm:col-span-2"><Input mono required {...text('wanInterface')} placeholder="wan1" /></Field>
            <Field label="First tag" className="sm:col-span-3"><Input mono min="1" max="4094" required {...number('vlanRangeStart', 1001)} /></Field>
            <Field label="Last tag" className="sm:col-span-3"><Input mono min="1" max="4094" required {...number('vlanRangeEnd', 1999)} /></Field>
          </div>
        </FieldGroup>

        <FieldGroup title="Way to the internet" about="The lab has a virtual firewall of its own. A link leads from there to the main one, which has the internet.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Link, on the side of the lab"><Input mono required {...text('labVdomLink')} placeholder="lab-root0" /></Field>
            <Field label="Link, on the side of the main firewall"><Input mono required {...text('rootVdomLink')} placeholder="lab-root1" /></Field>
            <Field label="Main virtual firewall (VDOM)"><Input mono required {...text('rootVdom')} placeholder="root" /></Field>
            <Field label="Address of the lab on the link" hint="The gateway of the route back to each network."><Input mono required {...text('routeGateway')} placeholder="10.255.254.2" /></Field>
          </div>
        </FieldGroup>

        <FieldGroup
          title="Switch port of the hosts" about="New networks are allowed on this port of a switch that the FortiGate manages, so that the hosts get them."
          actions={firewall && <Button size="small" onClick={loadSwitches} busy={switchesLoading}>Look for switches again</Button>}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Switch" optional hint={!firewall && 'Once the firewall is added, you can choose from its switches here.'}>
              {switches.length > 0 ? (
                <Select value={form.trunkSwitchSerial} onChange={(e) => set({ trunkSwitchSerial: e.target.value, trunkSwitchPort: '' })}>
                  <option value="">None</option>
                  {known(switches, form.trunkSwitchSerial).map((sw) => <option key={sw.name} value={sw.name}>{sw.name}{sw.serial && sw.serial !== sw.name ? ` (${sw.serial})` : ''}</option>)}
                </Select>
              ) : <Input mono {...text('trunkSwitchSerial')} placeholder={switchesLoading ? 'Looking…' : 'S124FN0000000001'} />}
            </Field>
            <Field label="Port" optional>
              {ports.length > 0 ? (
                <Select {...text('trunkSwitchPort')}>
                  <option value="">None</option>
                  {known(ports, form.trunkSwitchPort).map((p) => <option key={p.name} value={p.name}>{p.name}{p.vlan ? `, ${p.vlan}` : ''}{p.type === 'trunk' ? ` (bundle of ${p.members})` : ''}</option>)}
                </Select>
              ) : <Input mono {...text('trunkSwitchPort')} placeholder="port49" />}
            </Field>
          </div>
        </FieldGroup>

        <ErrorCallout error={error} />
      </div>
    </Modal>
  );
}
