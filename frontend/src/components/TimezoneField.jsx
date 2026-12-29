import { useId } from 'react';

// Suggestions only; any valid IANA name can be typed.
const COMMON = [
  'UTC', 'Europe/Copenhagen', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Europe/Madrid', 'Europe/Oslo', 'Europe/Stockholm',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Sao_Paulo',
  'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney',
];

export default function TimezoneField({ value, onChange }) {
  const id = useId();
  return (
    <label className="block text-xs text-gray-400">
      Timezone
      <input list={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Europe/Copenhagen" className="input mt-1.5" />
      <datalist id={id}>{COMMON.map((zone) => <option key={zone} value={zone} />)}</datalist>
    </label>
  );
}
