import { ALL_DAYS, DAY_LABELS, WEEKDAYS, WEEKENDS, dayActive, describeDays, toggleDay } from '../utils/schedule.js';

const PRESETS = [{ label: 'All', mask: ALL_DAYS }, { label: 'Weekdays', mask: WEEKDAYS }, { label: 'Weekends', mask: WEEKENDS }];
// Monday first; the bits stay Sunday = 0 … Saturday = 6.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

// Chooses the days of a repeating schedule, as the day mask the portal stores.
export default function DayPicker({ label = 'Days', value, onChange }) {
  return (
    <div role="group" aria-label={label}>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-xs text-gray-400">{label}</span>
        <div className="flex gap-1.5">
          {PRESETS.map((preset) => (
            <button key={preset.label} type="button" onClick={() => onChange(preset.mask)} className={`border px-2 py-0.5 font-mono text-[11px] uppercase tracking-wide transition-colors ${value === preset.mask ? 'border-orange-600 bg-orange-600/10 text-orange-400' : 'border-gray-700 text-gray-400 hover:text-gray-200'}`}>
              {preset.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex gap-1.5">
        {DAY_ORDER.map((day) => (
          <button key={day} type="button" aria-pressed={dayActive(value, day)} onClick={() => onChange(toggleDay(value, day))} className={`flex-1 border py-2 font-mono text-[11px] uppercase tracking-wide transition-colors ${dayActive(value, day) ? 'border-orange-600 bg-orange-600/10 text-orange-400' : 'border-gray-700 text-gray-400 hover:text-gray-200'}`}>
            {DAY_LABELS[day]}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-gray-400">{describeDays(value)}</p>
    </div>
  );
}
