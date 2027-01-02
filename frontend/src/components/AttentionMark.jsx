import { shortProblem } from '../utils/attention.js';

const TONES = { true: 'border-red-500/40 text-red-400', false: 'border-amber-500/40 text-amber-400' };

// What needs attention on a VM, as small marks on its card.
export default function AttentionMark({ problems }) {
  const marks = (problems || []).map((problem) => ({ urgent: problem.urgent, text: shortProblem(problem) })).filter((mark) => mark.text);
  if (!marks.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {marks.map(({ urgent, text }) => (
        <span key={text} className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-xs ${TONES[!!urgent]}`}>
          <svg aria-hidden="true" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 3.5v.01M10.3 4.3L2.6 17.6A2 2 0 004.3 20.6h15.4a2 2 0 001.7-3L13.7 4.3a2 2 0 00-3.4 0z" /></svg>
          {text}
        </span>
      ))}
    </div>
  );
}
