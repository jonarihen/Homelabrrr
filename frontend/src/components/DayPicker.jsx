import { Segmented } from './Tabs.jsx';
import { TextButton } from './sections.jsx';
import { ALL_DAYS, DAY_LABELS, WEEKDAYS, WEEKENDS, dayActive, describeDays, toggleDay } from '../utils/schedule.js';

// Monday first; the bits stay Sunday = 0 … Saturday = 6.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

// Chooses the days of a repeating schedule, as the day mask the portal stores.
export default function DayPicker({ label = 'Days', value, onChange }) {
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-4 text-xs">
        <span className="text-gray-400">{label}</span>
        <span className="flex gap-4">
          {[ALL_DAYS, WEEKDAYS, WEEKENDS].map((mask) => <TextButton key={mask} onClick={() => onChange(mask)}>{describeDays(mask)}</TextButton>)}
        </span>
      </div>
      <Segmented
        label={label} className="w-full [&>button]:min-w-0 [&>button]:flex-1 [&>button]:px-0"
        options={DAY_ORDER.map((day) => ({ value: day, label: DAY_LABELS[day] }))}
        value={DAY_ORDER.filter((day) => dayActive(value, day))} onChange={(day) => onChange(toggleDay(value, day))}
      />
      <p className="mt-1.5 text-xs text-gray-400">{describeDays(value)}</p>
    </div>
  );
}
