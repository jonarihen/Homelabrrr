// The three kinds of line on the map, told apart by more than their colour.
export const LINES = {
  all: { stroke: 'var(--ink-2)', say: 'allows everything' },
  some: { stroke: 'var(--ink-2)', strokeDasharray: '7 5', say: 'allows some services' },
  blocked: { stroke: 'var(--danger)', strokeDasharray: '2 5', say: 'blocks' },
};

export default function GraphLegend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1">
      {Object.entries(LINES).map(([kind, { say, ...line }]) => (
        <li key={kind} className="flex items-center gap-2">
          <svg aria-hidden="true" className="h-2 w-8"><line x1="0" y1="4" x2="32" y2="4" strokeWidth="2" {...line} /></svg>
          {say}
        </li>
      ))}
    </ul>
  );
}
