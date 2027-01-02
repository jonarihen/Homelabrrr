// What a rule can let through, with a word for who does not know the abbreviation.
export const SERVICES = [
  { name: 'ALL', label: 'All traffic' },
  { name: 'HTTP', label: 'HTTP', hint: 'websites' },
  { name: 'HTTPS', label: 'HTTPS', hint: 'secure websites' },
  { name: 'SSH', label: 'SSH', hint: 'terminal and files' },
  { name: 'RDP', label: 'RDP', hint: 'Windows desktop' },
  { name: 'DNS', label: 'DNS', hint: 'looking up names' },
  { name: 'PING', label: 'Ping', hint: 'is it there?' },
  { name: 'ALL_TCP', label: 'All TCP', hint: 'every TCP port' },
  { name: 'ALL_UDP', label: 'All UDP', hint: 'every UDP port' },
];

const SERVICE_LABELS = Object.fromEntries(SERVICES.map(service => [service.name, service.label]));

const isAll = (services = []) => !services.length || services.includes('ALL');

/** How a rule is drawn on the map, in step with GraphLegend: everything, some of it, or blocked. */
export const kindOf = ({ service, action }) => (action !== 'accept' ? 'blocked' : isAll(service) ? 'all' : 'some');

// For the middle of a sentence: "all traffic", "HTTPS and all UDP".
export function describeServices(services = []) {
  if (isAll(services)) return 'all traffic';
  const labels = services.map(service => (SERVICE_LABELS[service] || service).replace(/^All /, 'all '));
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`;
}

// The firewall's service objects to offer below the common ones. Those of a port
// forward go when the forward goes, so a policy must not depend on them. Services
// that come with the firewall have a category, the ones somebody made usually not.
export function ownServices(objects = []) {
  return objects
    .filter((o) => !o.managed && !SERVICE_LABELS[o.name])
    .sort((a, b) => !!a.category - !!b.category || a.name.localeCompare(b.name));
}

// FortiGate writes several ranges with spaces: "80 443".
export function servicePorts({ protocol = '', tcpPortrange = '', udpPortrange = '' }) {
  const ports = [tcpPortrange && `TCP ${tcpPortrange}`, udpPortrange && `UDP ${udpPortrange}`].filter(Boolean).join(', ');
  return ports || protocol;
}
