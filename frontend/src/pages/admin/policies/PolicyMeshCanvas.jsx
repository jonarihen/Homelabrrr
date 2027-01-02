import { Input } from '../../../components/Field.jsx';
import { Button, IconButton } from '../../../components/sections.jsx';
import GraphLegend from './GraphLegend.jsx';
import MeshRouteLines from './MeshRouteLines.jsx';
import { RouteTooltip, RoutePopover } from './MeshRouteCards.jsx';
import { NODE_HEIGHT, NODE_WIDTH } from './graphLayout.js';


// The pannable, zoomable map of the networks: what to do and the controls above
// it, the routes and the networks, and what the lines mean below it.
export default function PolicyMeshCanvas({ mesh, vlans, srcVlan, dstVlan, policiesLoading, onCardClick, onDeletePolicy }) {
  const {
    canvasRef, hoveredLine, dragOverrides, setHoveredLine, panOffset, panRef, zoom,
    linePopover, searchTerm, setSearchTerm, degreeMap, online, peerTags, meshMinHeight, nodePositions,
    handleCanvasPointerDown, handleNodePointerDown, recenterView, zoomBy,
  } = mesh;
  const moved = panOffset.x !== 0 || panOffset.y !== 0 || zoom !== 1 || Object.keys(dragOverrides).length > 0;
  const view = { transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoom})`, transformOrigin: '0 0' };
  const query = searchTerm.trim().toLowerCase();
  const reaches = (tag) => {
    const count = degreeMap.get(tag) || 0;
    return [count > 0 && `${count} rule${count === 1 ? '' : 's'}`, online.has(tag) && 'internet'].filter(Boolean).join(', ') || 'no rules';
  };

  return (
    <div className="min-w-0 border border-gray-800 bg-gray-900">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-800 px-4 py-2">
        <p role="status" className="min-w-0 flex-1 basis-52 text-[13px] text-gray-400">
          {srcVlan ? <>From <span className="font-medium text-gray-100">{srcVlan.name}</span>. Now choose where it may go.</> : 'Choose the network that wants to reach another one.'}
        </p>
        {moved && <Button size="small" onClick={recenterView}>Recenter</Button>}
        <div className="w-40"><Input type="search" aria-label="Find a network" placeholder="Find a network" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} /></div>
        <div className="flex items-center">
          <IconButton label="Zoom out" icon="M5 12h14" onClick={() => zoomBy(1 / 1.25)} />
          <span className="w-11 text-center font-mono text-xs text-gray-400">{Math.round(zoom * 100)}%</span>
          <IconButton label="Zoom in" icon="M12 5v14M5 12h14" onClick={() => zoomBy(1.25)} />
        </div>
      </div>

      <div
        ref={canvasRef}
        data-mesh
        className="relative h-[calc(100dvh-19rem)] overflow-hidden bg-gray-950"
        style={{ minHeight: `${meshMinHeight}px`, cursor: panRef.current ? 'grabbing' : 'grab' }}
        onMouseLeave={() => setHoveredLine(null)}
        onPointerDown={handleCanvasPointerDown}
      >
        {/* So that one sees the ground move while dragging it. */}
        <div className="pointer-events-none absolute -inset-[100%] bg-[radial-gradient(var(--line)_1px,transparent_1px)] bg-[size:32px_32px]" style={view} />

        {policiesLoading && (
          <div role="status" className="absolute inset-0 z-20 flex items-center justify-center bg-gray-950/70">
            <span className="text-sm text-gray-400">Loading the rules…</span>
          </div>
        )}

        <MeshRouteLines mesh={mesh} />
        {hoveredLine && !linePopover && <RouteTooltip mesh={mesh} />}
        {linePopover && <RoutePopover mesh={mesh} onDelete={onDeletePolicy} />}

        {/* The node layer spans the canvas above the routes, so only the nodes themselves take the pointer. */}
        <div className="pointer-events-none absolute inset-0 z-[4]" style={view}>
          {vlans.map((vlan) => {
            const position = nodePositions[vlan.tag];
            if (!position) return null;

            const isSource = srcVlan?.tag === vlan.tag;
            const isDestination = dstVlan?.tag === vlan.tag;
            const isPeer = peerTags.has(vlan.tag);
            const matchesSearch = query && (vlan.name.toLowerCase().includes(query) || String(vlan.tag).includes(query));

            return (
              <button
                key={vlan.tag}
                type="button"
                aria-pressed={isSource}
                data-found={matchesSearch ? '' : undefined}
                onClick={() => onCardClick(vlan)}
                onPointerDown={(e) => handleNodePointerDown(e, vlan)}
                className={`pointer-events-auto absolute flex cursor-grab flex-col items-center justify-center border px-3 text-center transition-[opacity,border-color,background-color] hover:bg-gray-700 active:cursor-grabbing ${
                  isSource ? 'border-orange-600 bg-gray-800' : isDestination || matchesSearch ? 'border-gray-100 bg-gray-800' : isPeer ? 'border-gray-400 bg-gray-900' : srcVlan ? 'border-gray-800 bg-gray-900' : 'border-gray-700 bg-gray-900'
                }`}
                style={{
                  width: NODE_WIDTH,
                  height: NODE_HEIGHT,
                  left: `${position.x}px`,
                  top: `${position.y}px`,
                  opacity: query && !matchesSearch ? 0.22 : 1,
                  transform: 'translate(-50%, -50%)',
                }}
              >
                <span title={vlan.name} className="max-w-full truncate text-sm font-medium text-gray-100">{vlan.name}</span>
                <span className="font-mono text-xs text-gray-400">VLAN {vlan.tag}</span>
                <span className="text-xs text-gray-400">{isSource ? 'from here' : isDestination ? 'to here' : !srcVlan ? reaches(vlan.tag) : isPeer ? 'has a rule with it' : 'no rule yet'}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-gray-800 px-4 py-2.5 text-xs text-gray-400">
        <GraphLegend />
        <p>Scroll to zoom. Drag the ground to move it, or a network to put it elsewhere.</p>
      </div>
    </div>
  );
}
