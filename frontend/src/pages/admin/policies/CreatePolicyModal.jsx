import { useEffect, useState } from 'react';
import api from '../../../api.js';
import Callout from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import { Checkbox, Input } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button, Fact } from '../../../components/sections.jsx';
import { SERVICES, describeServices, ownServices, servicePorts } from './services.js';

// A new rule between two networks: what it lets through, one way or both, and the same in words.
export default function CreatePolicyModal({
  firewallId, srcVlan, dstVlan, selectedServices, setSelectedServices, bidirectional, setBidirectional, creating, error, onCancel, onCreate,
}) {
  // Read when the form opens, so an object made a moment ago is there.
  const [own, setOwn] = useState({ items: [], error: '' });
  const [find, setFind] = useState('');
  useEffect(() => {
    let open = true;
    api.get('/admin/objects/services', { params: { firewallId } })
      .then(({ data }) => { if (open) setOwn({ items: ownServices(data), error: '' }); })
      .catch(() => { if (open) setOwn({ items: [], error: 'The services of this firewall could not be loaded. Close this form and open it again to retry.' }); });
    return () => { open = false; };
  }, [firewallId]);
  const needle = find.trim().toLowerCase();
  const found = own.items.filter((o) => selectedServices.has(o.name) || `${o.name} ${servicePorts(o)}`.toLowerCase().includes(needle));

  const toggleService = (svc) => {
    setSelectedServices(prev => {
      const next = new Set(prev);
      if (svc === 'ALL') return new Set(['ALL']);
      next.delete('ALL');
      if (next.has(svc)) next.delete(svc);
      else next.add(svc);
      if (next.size === 0) next.add('ALL');
      return next;
    });
  };
  const everything = selectedServices.has('ALL');
  const network = (vlan) => <>{vlan.name} <span className="font-mono text-xs text-gray-400">{vlan.fwSubnet}</span></>;

  return (
    <Modal
      title="New network rule" onClose={onCancel} onSubmit={onCreate}
      actions={<><Button onClick={onCancel}>Cancel</Button><Button type="submit" kind="primary" busy={creating}>Create rule</Button></>}
    >
      <dl>
        <Fact label="From">{network(srcVlan)}</Fact>
        <Fact label="To">{network(dstVlan)}</Fact>
      </dl>

      <fieldset>
        <legend className="mb-2 text-xs text-gray-400">What may pass</legend>
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-3">
          {SERVICES.map(({ name, label, hint }) => <Checkbox key={name} checked={selectedServices.has(name)} onChange={() => toggleService(name)} label={label} hint={hint} className={name === 'ALL' ? 'sm:col-span-3' : ''} />)}
        </div>
      </fieldset>

      {own.error && <p className="text-xs text-red-400">{own.error}</p>}
      {own.items.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-xs text-gray-400">More services on this firewall</legend>
          {own.items.length > 6 && <Input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or port" aria-label="Find a service" />}
          <div className="max-h-40 divide-y divide-gray-800 overflow-y-auto border border-gray-800">
            {found.map((object) => (
              <div key={object.name} className="flex items-center justify-between gap-3 px-3 py-2">
                <Checkbox checked={selectedServices.has(object.name)} onChange={() => toggleService(object.name)} label={object.name} className="min-w-0 flex-1" />
                <span className="shrink-0 font-mono text-xs text-gray-400">{servicePorts(object)}</span>
              </div>
            ))}
            {found.length === 0 && <p className="px-3 py-2 text-xs text-gray-400">No service matches “{find.trim()}”.</p>}
          </div>
        </fieldset>
      )}

      <Checkbox checked={bidirectional} onChange={(e) => setBidirectional(e.target.checked)} label="Also the other way" hint={`Lets ${dstVlan.name} open connections to ${srcVlan.name} too. Answers come back in any case.`} />

      <Callout tone={everything ? 'warning' : 'info'} role="status">
        <p className="text-gray-100">Allows {describeServices(Array.from(selectedServices))} from {srcVlan.name} to {dstVlan.name}{bidirectional ? `, and the same from ${dstVlan.name} to ${srcVlan.name}` : ''}.</p>
        {everything && <p className="mt-0.5">Every machine in {srcVlan.name} can then reach every port in {dstVlan.name}. Choose single services if that is enough.</p>}
      </Callout>
      <ErrorCallout error={error} />
    </Modal>
  );
}
