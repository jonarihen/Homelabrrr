import { useEffect, useState } from 'react';
import api from '../../../api.js';
import { Fact } from '../../../components/sections.jsx';

/** What a firewall can carry; the numbers are its own setting. */
export const tagRange = (fw) => `${fw.vlan_range_start || 1001}–${fw.vlan_range_end || 1999}`;
export const inRange = (fw, tag) => tag >= (fw.vlan_range_start || 1001) && tag <= (fw.vlan_range_end || 1999);

/** The addresses a managed network gets when nobody chose another scheme: tag 1126 is 10.11.26.0/24. */
export function defaultSubnet(tag) {
  const number = parseInt(tag, 10);
  if (!number || String(number).length !== 4) return null;
  const digits = String(number);
  const [second, third] = [parseInt(digits.slice(0, 2), 10), parseInt(digits.slice(2, 4), 10)];
  if (second > 255 || third > 255) return null;
  return {
    network: `10.${second}.${third}.0/24`,
    gateway: `10.${second}.${third}.1`,
    dhcp: `10.${second}.${third}.10 to 10.${second}.${third}.254`,
  };
}

// What a sync of `tag` would provision on each target firewall: the backend
// renders that firewall's vlan_provision interface step. null while loading.
export function useSubnetPreviews(tag, targets, enabled) {
  const [previews, setPreviews] = useState(null);
  const targetKey = targets.map((fw) => `${fw.id}:${fw.name}`).join(',');
  useEffect(() => {
    setPreviews(null);
    if (!enabled || !Number.isInteger(tag) || targets.length === 0) return undefined;
    let cancelled = false;
    // A failed lookup stays visible as unavailable; never fall back to the default silently.
    Promise.all(targets.map((fw) => api.get(`/admin/vlans/subnet/${tag}`, { params: { firewallId: fw.id } })
      .then((r) => ({ id: fw.id, name: fw.name, network: r.data.network, gateway: r.data.gateway, recorded: r.data.recorded }))
      .catch(() => ({ id: fw.id, name: fw.name, network: null }))))
      .then((list) => { if (!cancelled) setPreviews(list); });
    return () => { cancelled = true; };
    // targets is re-derived every render; targetKey tracks its content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tag, targetKey, enabled]);
  return previews;
}

/** The addresses a network gets on each firewall, as [{ id, name, network, gateway, recorded }]. */
export function SubnetFacts({ previews }) {
  if (!previews) return <p role="status" className="text-xs text-gray-400">Looking up its addresses…</p>;
  return (
    <dl>
      {previews.map((fw) => (
        <Fact key={fw.id} label={`Addresses on ${fw.name}`}>
          {fw.network ? <>
            <span className="font-mono">{fw.network}</span>
            {fw.gateway && <span className="block text-xs text-gray-400">gateway <span className="font-mono">{fw.gateway}</span></span>}
            {fw.recorded === false && <span className="block text-xs text-yellow-400">The workflow has no interface step for this tag, so these are the default ones and are not recorded.</span>}
          </> : <span className="text-yellow-400">Could not be looked up</span>}
        </Fact>
      ))}
    </dl>
  );
}
