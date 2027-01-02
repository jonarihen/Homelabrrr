import { MUTED_LINE_OPACITY, clamp } from './graphLayout.js';
import { LINES } from './GraphLegend.jsx';

// SVG layer of policy routes: for each a wide hit area, the line, and an arrow on it.
export default function MeshRouteLines({ mesh }) {
  const { canvasRef, canvasSize, panRef, hoveredLine, setHoveredLine, setTooltipPos, linePopover, setLinePopover, panOffset, zoom, lines } = mesh;
  const follow = (e) => {
    const canvasRect = canvasRef.current.getBoundingClientRect();
    setTooltipPos({ x: e.clientX - canvasRect.left, y: e.clientY - canvasRect.top - 16 });
  };
  // Decorative strokes inherit pointer-events: none; only each route's hit path opts back in.
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 z-[3] h-full w-full" style={{ overflow: 'visible' }}>
      <g transform={`translate(${panOffset.x}, ${panOffset.y}) scale(${zoom})`}>
        {lines.map(line => {
          const marked = hoveredLine === line.id || linePopover?.id === line.id;
          const { stroke, strokeDasharray } = LINES[line.kind];
          const color = marked && line.kind !== 'blocked' ? 'var(--ink)' : stroke;
          return (
            <g key={line.id} opacity={line.isFocused ? 1 : MUTED_LINE_OPACITY}>
              <path
                d={line.pathD}
                stroke="transparent"
                strokeWidth={24}
                fill="none"
                style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (panRef.current?.moved) return;
                  const canvasRect = canvasRef.current.getBoundingClientRect();
                  setLinePopover({
                    id: line.id,
                    x: clamp(e.clientX - canvasRect.left, 140, Math.max(140, canvasSize.width - 140)),
                    y: e.clientY - canvasRect.top,
                  });
                  setHoveredLine(null);
                }}
                onMouseEnter={(e) => { setHoveredLine(line.id); follow(e); }}
                onMouseMove={follow}
                onMouseLeave={() => setHoveredLine(null)}
              />
              <path d={line.pathD} stroke={color} strokeWidth={marked ? 3 : 1.5} strokeDasharray={strokeDasharray} fill="none" />
              <path d="M -6 -5 L 6 0 L -6 5 Z" fill={color} transform={`translate(${line.arrow.x}, ${line.arrow.y}) rotate(${line.arrow.angle}) scale(${marked ? 1.3 : 1})`} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
