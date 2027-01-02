// What one network may reach, as the phone's list shows it: the internet, every
// other network of the firewall, and rules to anything else. The firewall keeps
// one policy per pair, so a target either has its policies or can get one.
export function reachFrom(source, vlans, policies) {
  const own = policies.filter((p) => p.srcVlan?.tag === source.tag);
  const byName = (a, b) => a.name.localeCompare(b.name);
  const networks = vlans.filter((v) => v.tag !== source.tag)
    .map((vlan) => ({ key: `vlan-${vlan.tag}`, name: vlan.name, vlan, policies: own.filter((p) => p.dstVlan?.tag === vlan.tag) }))
    .sort(byName);
  const known = new Set(networks.flatMap((target) => target.policies));
  const others = own.filter((p) => !p.isInternet && !known.has(p))
    .map((p) => ({ key: `policy-${p.policyid}`, name: p.dstVlan?.name || p.dstintf, vlan: null, policies: [p] }));
  return [
    { key: 'internet', name: 'Internet', vlan: null, policies: own.filter((p) => p.isInternet) },
    // What is open already comes first.
    ...[...networks.filter((t) => t.policies.length), ...others].sort(byName),
    ...networks.filter((t) => !t.policies.length),
  ];
}
