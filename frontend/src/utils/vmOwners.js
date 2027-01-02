// The list of VMs, searched and filtered by who has them. The server decides who
// is told: `vm.owners` is missing for people who only learn whether it is theirs.

/** Does a VM match what was typed: its name, number, address or owner? */
export function matchesVm(vm, query) {
  const text = query.trim().toLowerCase();
  const fields = [vm.name, vm.vmid, vm.detectedIp, ...(vm.owners || []).map((owner) => owner.name)];
  return fields.some((field) => String(field ?? '').toLowerCase().includes(text));
}

/** A template belongs to nobody by nature, so it does not count as left over. */
export const isNobodys = (vm) => !!vm.owners && !vm.owners.length && !vm.template;

export const OWNER_FILTERS = { All: () => true, Mine: (vm) => !!vm.mine, 'Nobody’s': isNobodys };
