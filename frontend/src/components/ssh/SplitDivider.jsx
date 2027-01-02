import { useRef } from 'react';
import { HALF, RATIO, clampRatio } from '../../utils/workspaceLayout.js';

const STEP = 2;
const BIG_STEP = 10;

/**
 * The line between the two sides of a split. `ratio` is the width of the left one
 * in percent. `onDrag` follows the pointer, and hears null when it lets go;
 * `onResize` is for a place to keep.
 */
export default function SplitDivider({ ratio, onDrag, onResize }) {
  const dragged = useRef(null);
  const move = (event) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { left, width } = event.currentTarget.parentElement.getBoundingClientRect();
    dragged.current = clampRatio(((event.clientX - left) / width) * 100);
    onDrag(dragged.current);
  };
  const drop = () => {
    if (dragged.current !== null) onResize(dragged.current);
    dragged.current = null;
    onDrag(null);
  };
  const press = (event) => {
    const step = event.shiftKey ? BIG_STEP : STEP;
    const next = { ArrowLeft: ratio - step, ArrowRight: ratio + step, Home: RATIO.min, End: RATIO.max, Enter: HALF }[event.key];
    if (next === undefined || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    onResize(next);
  };
  return (
    <div
      role="separator" aria-orientation="vertical" aria-label="Divider between the two servers" tabIndex={0}
      aria-valuemin={RATIO.min} aria-valuemax={RATIO.max} aria-valuenow={ratio} aria-valuetext={`Left side ${ratio}%`}
      title="Drag to resize. Double click for two halves."
      // The terminal keeps the keyboard while the mouse moves the line.
      onPointerDown={(event) => { if (event.button === 0) { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); } }}
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={move} onLostPointerCapture={drop} onDoubleClick={() => onResize(HALF)} onKeyDown={press}
      style={{ order: 1 }}
      className="relative z-10 w-px shrink-0 cursor-col-resize touch-none select-none bg-gray-600 outline-none before:absolute before:inset-y-0 before:-inset-x-1.5 after:pointer-events-none after:absolute after:inset-y-0 after:-inset-x-px hover:after:bg-orange-600 focus-visible:after:bg-orange-600 active:after:bg-orange-600 pointer-coarse:before:-inset-x-4"
    />
  );
}
