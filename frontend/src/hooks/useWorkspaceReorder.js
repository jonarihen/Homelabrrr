import { useRef, useState } from 'react';

// Each tab strip has its own drag source. Never accept a channel dragged
// from another server (even when both use the same local channel IDs).
export default function useWorkspaceReorder(move, vertical = false) {
  const source = useRef(null);
  const [over, setOver] = useState(null);
  const reset = () => { source.current = null; setOver(null); };
  return (id, index) => ({
    draggable: true,
    'data-over': over === id || undefined,
    onDragStart(event) {
      source.current = id;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-workspace-item', String(id));
    },
    onDragOver(event) {
      if (source.current == null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setOver(id);
    },
    onDragLeave(event) {
      if (!event.currentTarget.contains(event.relatedTarget)) setOver(null);
    },
    onDrop(event) {
      if (source.current == null) return;
      event.preventDefault();
      move(source.current, index);
      reset();
    },
    onDragEnd: reset,
    onKeyDown(event) {
      if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
      const step = [vertical ? 'ArrowUp' : 'ArrowLeft', vertical ? 'ArrowDown' : 'ArrowRight'].indexOf(event.key);
      if (step === -1) return;
      event.preventDefault();
      const target = event.target;
      move(id, index + (step ? 1 : -1));
      requestAnimationFrame(() => target.focus());
    },
  });
}
