import Field, { Select } from '../../../components/Field.jsx';
import Status from '../../../components/Status.jsx';
import { Button, Row, Rows } from '../../../components/sections.jsx';
import { describeServices } from './services.js';
import { reachFrom } from './reachable.js';

// The map in words: choose a network, see what it may reach, allow more or delete.
// It stands beside the map, and on a phone in its place, where its circles have no room.
export default function PolicyList({ vlans, policies, srcVlan, hint, onSource, onAllow, onDelete }) {
  return (
    <div className="space-y-4">
      <Field label="From network" hint={!srcVlan && hint}>
        <Select value={srcVlan?.tag ?? ''} onChange={(e) => onSource(vlans.find((v) => String(v.tag) === e.target.value) || null)}>
          <option value="">Choose a network…</option>
          {vlans.map((v) => <option key={v.tag} value={v.tag}>{v.name} (VLAN {v.tag})</option>)}
        </Select>
      </Field>
      {srcVlan && (
        <section className="space-y-2" aria-label={`What ${srcVlan.name} may reach`}>
          <div className="flex items-start justify-between gap-3">
            <h2 className="min-w-0 break-words text-[15px] font-semibold text-gray-100">What {srcVlan.name} may reach</h2>
            <Button size="small" kind="quiet" onClick={() => onSource(null)}>Clear</Button>
          </div>
          <Rows>
            {reachFrom(srcVlan, vlans, policies).flatMap((target) => (target.policies.length ? target.policies : [null]).map((p) => (
              <Row
                key={`${target.key}-${p?.policyid ?? ''}`}
                title={<>{target.name}{target.vlan && <span className="ml-2 font-mono text-xs text-gray-400">{target.vlan.fwSubnet}</span>}</>}
                about={p ? <Status tone={p.action === 'accept' ? 'ok' : 'danger'} className="items-baseline whitespace-normal!">{p.action === 'accept' ? 'Allowed' : 'Blocked'}: {describeServices(p.service)}</Status> : <Status>Not allowed</Status>}
              >
                {p && !p.isInternet && <Button size="small" kind="danger" onClick={() => onDelete(p.policyid)} aria-label={`Delete the rule to ${target.name}`}>Delete</Button>}
                {!p && target.vlan && <Button size="small" onClick={() => onAllow(target.vlan)} aria-label={`Allow ${target.name}`}>Allow…</Button>}
              </Row>
            )))}
          </Rows>
        </section>
      )}
    </div>
  );
}
