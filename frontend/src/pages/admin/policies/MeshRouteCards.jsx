import { Button, IconButton } from '../../../components/sections.jsx';
import { clamp } from './graphLayout.js';
import { describeServices } from './services.js';

const says = (line) => `${line.action === 'accept' ? 'Allows' : 'Blocks'} ${describeServices(line.services)}`;

// Card that follows the cursor while hovering a route.
export function RouteTooltip({ mesh }) {
  const { hoveredLine, tooltipPos, canvasSize, lines } = mesh;
  const line = lines.find(item => item.id === hoveredLine);
  if (!line) return null;
  // Clamp inside the canvas; flip below the cursor near the top edge
  const flipBelow = tooltipPos.y < 90;
  return (
    <div
      className="pointer-events-none absolute z-10 w-max max-w-64 border border-gray-700 bg-gray-800 px-3 py-2"
      style={{
        left: clamp(tooltipPos.x, 130, Math.max(130, canvasSize.width - 130)),
        top: tooltipPos.y,
        transform: flipBelow ? 'translate(-50%, 32px)' : 'translate(-50%, -100%)',
      }}
    >
      <p className="break-words text-[13px] text-gray-100">{line.srcName} to {line.dstName}</p>
      <p className="mt-0.5 text-xs text-gray-400">{says(line)}</p>
    </div>
  );
}

// Card pinned by clicking a route, with its delete action.
export function RoutePopover({ mesh, onDelete }) {
  const { linePopover, setLinePopover, lines } = mesh;
  const line = lines.find(item => item.id === linePopover.id);
  if (!line) return null;
  return (
    <div
      data-mesh-overlay
      role="group"
      aria-label={`Rule from ${line.srcName} to ${line.dstName}`}
      className="absolute z-30 w-64 border border-gray-700 bg-gray-800 p-3"
      style={{
        left: linePopover.x,
        top: linePopover.y,
        transform: linePopover.y < 160 ? 'translate(-50%, 14px)' : 'translate(-50%, calc(-100% - 10px))',
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-gray-100">{line.srcName} to {line.dstName}</p>
          <p className="mt-0.5 text-xs text-gray-400">{says(line)}</p>
        </div>
        <IconButton label="Close" icon="M6 18L18 6M6 6l12 12" onClick={() => setLinePopover(null)} className="-mr-1.5 -mt-1.5" />
      </div>
      <Button kind="danger" size="small" onClick={() => onDelete(line.id)} className="mt-3 w-full">Delete this rule</Button>
    </div>
  );
}
