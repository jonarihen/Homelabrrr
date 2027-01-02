import { useId } from 'react';
import { Select } from '../Field.jsx';

/** Which firewall a page is about, for its header. Nothing when there is only one. */
export default function FirewallSelect({ firewalls, value, onChange }) {
  const id = useId();
  if (firewalls.length < 2) return null;
  return (
    <div className="flex items-center gap-2 text-xs text-gray-400">
      <label htmlFor={id}>Firewall</label>
      <div><Select id={id} value={value ?? ''} onChange={(event) => onChange(Number(event.target.value))}>
        {firewalls.map((fw) => <option key={fw.id} value={fw.id}>{fw.name}</option>)}
      </Select></div>
    </div>
  );
}
