import { Button, Rows } from '../../../components/sections.jsx';
import { describeServices } from './services.js';
import { reachFrom } from './reachable.js';

// The mesh needs room for its circles, so a phone gets the same as a list:
// choose a network, see what it may reach, allow more or delete.
export default function PolicyList({ vlans, policies, srcVlan, loading, onSource, onAllow, onDelete }) {
  if (vlans.length === 0) {
    return <p className="mt-5 text-sm text-gray-400">{loading ? 'Loading…' : 'No VLANs are synced to this firewall yet. Sync them on the VLANs page first.'}</p>;
  }
  return (
    <div className="mt-5 space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-xs text-gray-400">From network</span>
        <select value={srcVlan?.tag ?? ''} onChange={(e) => onSource(vlans.find((v) => String(v.tag) === e.target.value) || null)} className="input">
          <option value="">Choose a network…</option>
          {vlans.map((v) => <option key={v.tag} value={v.tag}>{v.name} (VLAN {v.tag})</option>)}
        </select>
      </label>
      {srcVlan && (
        <section className="space-y-2" aria-label={`What ${srcVlan.name} may reach`}>
          <h2 className="text-sm text-gray-100">What {srcVlan.name} may reach</h2>
          <Rows>
            {reachFrom(srcVlan, vlans, policies).map((target) => (
              <div key={target.key} className="space-y-2 px-4 py-3">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-gray-100">
                  {target.name}
                  {target.vlan && <span className="font-mono text-xs text-gray-400">{target.vlan.fwSubnet}</span>}
                </p>
                {target.policies.map((p) => (
                  <div key={p.policyid} className="flex items-center justify-between gap-3">
                    <span className={`text-xs ${p.action === 'accept' ? 'text-green-400' : 'text-red-400'}`}>{p.action === 'accept' ? 'Allowed' : 'Blocked'}: {describeServices(p.service)}</span>
                    {!p.isInternet && <Button kind="danger" onClick={() => onDelete(p.policyid)} aria-label={`Delete the policy to ${target.name}`}>Delete</Button>}
                  </div>
                ))}
                {target.policies.length === 0 && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-gray-400">No policy</span>
                    {target.vlan && <Button onClick={() => onAllow(target.vlan)} aria-label={`Allow ${target.name}`}>Allow…</Button>}
                  </div>
                )}
              </div>
            ))}
          </Rows>
        </section>
      )}
    </div>
  );
}
