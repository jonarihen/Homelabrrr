import Status from './Status.jsx';

const STATES = {
  done: ['ok', 'Done'], active: ['busy', 'Working…'], error: ['danger', 'Failed'], skipped: ['off', 'Skipped'],
  blocked: ['warning', 'Held'], // it waits for somebody, and trying again alone does not help
};

/** What a longer job goes through, one line each: [{ key, label, status, note }]. */
export default function Steps({ label, steps }) {
  const stopped = steps.some((step) => step.status === 'error');
  return (
    <ol aria-label={label} className="divide-y divide-gray-800 text-sm">
      {steps.map((step) => {
        const [tone, word] = STATES[step.status] || ['off', stopped ? 'Not started' : 'Waiting'];
        return (
          <li key={step.key} className="flex items-baseline justify-between gap-4 py-2">
            <span className="min-w-0">
              <span className={STATES[step.status] ? 'text-gray-100' : 'text-gray-400'}>{step.label}</span>
              {step.note && <span className="mt-0.5 block text-xs text-gray-400 wrap-anywhere">{step.note}</span>}
            </span>
            <Status tone={tone} className="shrink-0">{word}</Status>
          </li>
        );
      })}
    </ol>
  );
}
