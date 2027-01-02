import { ipv4InCidr } from './ipPolicy.ts';

interface KnownAddresses {
  recorded: string[]; // saved for the console, checked against the saver's networks then
  detected: { ip: string; source: string }[]; // the newest detection
  granted: string[]; // target of a public address an administrator gave to this person for this VM
  networks: string[]; // the networks of the person's own VLANs
  elsewhere: Set<string>; // addresses the portal also knows for another VM
}

// Only the firewall's word counts by itself. A guest can report any address through
// its agent, and a cloud-init address is typed in by whoever makes the VM.
const FROM_FIREWALL = ['dhcp_reservation', 'dhcp_lease'];

/**
 * The addresses that are this VM's as far as the portal can tell. What others set up
 * for them may be shown to whoever the VM is assigned to. Addresses get reused, and
 * members choose the one saved for their VM, so one that another VM has as well is
 * nobody's until that is cleared up.
 */
export function confirmedAddresses({ recorded, detected, granted, networks, elsewhere }: KnownAddresses): string[] {
  const vouched = new Set([...recorded, ...granted, ...detected.filter((d) => FROM_FIREWALL.includes(d.source)).map((d) => d.ip)]);
  return [...new Set([...vouched, ...detected.map((d) => d.ip)])]
    .filter((ip) => !elsewhere.has(ip) && (vouched.has(ip) || networks.some((cidr) => ipv4InCidr(ip, cidr))));
}
