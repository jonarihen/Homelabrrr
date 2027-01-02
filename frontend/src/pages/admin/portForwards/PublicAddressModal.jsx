import { useState } from 'react';
import api from '../../../api.js';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Input } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button } from '../../../components/sections.jsx';

/** The address of a firewall on the internet, and where that is connected. */
export default function PublicAddressModal({ firewall, onClose, onSaved }) {
  const [externalIp, setExternalIp] = useState(firewall.external_ip || '');
  const [rootWanZone, setRootWanZone] = useState(firewall.root_wan_zone || 'underlay');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api.put(`/admin/firewalls/${firewall.id}/wan-config`, { externalIp, rootWanZone });
      onSaved({ external_ip: externalIp, root_wan_zone: rootWanZone });
    } catch (err) {
      setError(err.response?.data?.error || 'The address could not be saved. Try again.');
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Public address of ${firewall.name}`} size="sm" onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>Save</Button></>}
    >
      <Field label="Public address" hint="What people on the internet connect to. Port forwards that exist already keep the address they have.">
        <Input mono required value={externalIp} onChange={(e) => setExternalIp(e.target.value)} placeholder="203.0.113.10" />
      </Field>
      <Field label="Interface or zone to the internet" hint="Its name on the main virtual firewall.">
        <Input mono value={rootWanZone} onChange={(e) => setRootWanZone(e.target.value)} placeholder="underlay" />
      </Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}
