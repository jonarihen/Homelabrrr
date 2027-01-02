import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ErrorCallout from '../components/ErrorCallout.jsx';
import SSHSessionPanel from '../components/SSHSessionPanel.jsx';
import VNCSessionPanel from '../components/VNCSessionPanel.jsx';
import { Button, IconButton } from '../components/sections.jsx';
import { useAuth } from './AuthContext.jsx';
import { useConfirm } from './FeedbackContext.jsx';
import { UNSAVED_FILE } from '../hooks/useUnsavedChangesGuard.js';
import { displayNode, routeNode, vmIdentityKey } from '../utils/nodeRef.js';
import { computeTileLayout } from '../utils/tileSessions.js';
import { consoleSessionUrl } from '../utils/consolePopOut.js';
import { fitToViewport } from '../utils/fitToViewport.js';

const ConsoleSessionsContext = createContext(null);

let sessionCounter = 0;

function nextSessionId() {
  sessionCounter += 1;
  return `console-${Date.now()}-${sessionCounter}`;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function getViewport() {
  if (typeof window === 'undefined') {
    return { width: 1440, height: 900 };
  }

  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function createSessionGeometry(type, openCount) {
  const { width, height } = getViewport();
  const sidebarOffset = width >= 1024 ? 248 : 16;
  const maxWidth = Math.max(360, width - sidebarOffset - 24);
  const maxHeight = Math.max(320, height - 104);
  const preferredWidth = type === 'vnc' ? 1040 : 860;
  const preferredHeight = type === 'vnc' ? 720 : 620;
  const minWidth = type === 'vnc' ? 440 : 420;
  const minHeight = type === 'vnc' ? 320 : 340;
  const windowWidth = clamp(preferredWidth, Math.min(minWidth, maxWidth), maxWidth);
  const windowHeight = clamp(preferredHeight, Math.min(minHeight, maxHeight), maxHeight);
  const cascadeX = (openCount % 4) * 34;
  const cascadeY = (openCount % 4) * 26;

  return fitToViewport({
    width: windowWidth,
    height: windowHeight,
    x: clamp(sidebarOffset + 20 + cascadeX, 12, width - windowWidth - 12),
    y: clamp(68 + cascadeY, 12, height - windowHeight - 72),
  }, { width, height });
}

function normalizeVm(vm) {
  const nodeRef = routeNode(vm);
  return {
    ...vm,
    nodeRef,
    node: displayNode(nodeRef || vm?.node),
  };
}

export function ConsoleSessionsProvider({ children }) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [sessions, setSessions] = useState([]);
  const unsaved = useRef(new Set()); // windows with a changed file in the editor
  const noteUnsaved = useCallback((id, value) => { unsaved.current[value ? 'add' : 'delete'](id); }, []);
  const [portalReady, setPortalReady] = useState(false);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    if (!user) {
      setSessions([]);
    }
  }, [user]);

  // Keep every window reachable when the viewport shrinks (phone rotation, small screens).
  useEffect(() => {
    const refit = () => setSessions((current) => {
      const fitted = current.map((session) => fitToViewport(session, getViewport()));
      return fitted.some((session, i) => session !== current[i]) ? fitted : current;
    });
    window.addEventListener('resize', refit);
    return () => window.removeEventListener('resize', refit);
  }, []);

  const focusSession = useCallback((id) => {
    setSessions((current) => {
      const target = current.find((session) => session.id === id);
      if (!target) return current;
      return [...current.filter((session) => session.id !== id), target];
    });
  }, []);

  const openSession = useCallback((type, vm, options) => {
    const normalizedVm = normalizeVm(vm);

    setSessions((current) => {
      const instance = current.filter((session) => (
        session.type === type && vmIdentityKey(session.vm) === vmIdentityKey(normalizedVm)
      )).length + 1;

      return [
        ...current,
        {
          id: nextSessionId(),
          type,
          instance,
          vm: normalizedVm,
          minimized: false,
          ...options,
          ...createSessionGeometry(type, current.filter((session) => !session.minimized).length),
        },
      ];
    });
  }, []);

  const openSshSession = useCallback((vm, options) => openSession('ssh', vm, options), [openSession]);
  const openVncSession = useCallback((vm) => openSession('vnc', vm), [openSession]);

  const minimizeSession = useCallback((id) => {
    setSessions((current) => current.map((session) => (
      session.id === id ? { ...session, minimized: true } : session
    )));
  }, []);

  const restoreSession = useCallback((id) => {
    setSessions((current) => {
      const target = current.find((session) => session.id === id);
      if (!target) return current;

      const restored = { ...target, minimized: false };
      return [...current.filter((session) => session.id !== id), restored];
    });
  }, []);

  const closeSession = useCallback(async (id) => {
    if (unsaved.current.has(id) && !await confirm(UNSAVED_FILE)) return;
    setSessions((current) => current.filter((session) => session.id !== id));
  }, [confirm]);

  const moveSession = useCallback((id, position) => {
    setSessions((current) => current.map((session) => (
      session.id === id ? { ...session, ...position } : session
    )));
  }, []);

  const tileSessions = useCallback((mode) => {
    setSessions((current) => {
      const visible = current.filter((s) => !s.minimized);
      if (visible.length < 2) return current;

      const layout = computeTileLayout(visible, mode, getViewport()).map((rect) => fitToViewport(rect, getViewport()));
      const updates = new Map(layout.map((l) => [l.id, l]));

      return current.map((session) => {
        const upd = updates.get(session.id);
        return upd ? { ...session, x: upd.x, y: upd.y, width: upd.width, height: upd.height } : session;
      });
    });
  }, []);

  const popOutSession = useCallback((id) => {
    const session = sessions.find((s) => s.id === id);
    if (!session) return;
    const stay = (popOutError) => setSessions((current) => current.map((s) => (s.id === id ? { ...s, popOutError } : s)));
    if (unsaved.current.has(id)) {
      stay('Save or close the file you are editing first. It does not move to the new tab.');
      return;
    }

    const url = consoleSessionUrl(session);
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      stay('Pop-up blocked. Allow pop-ups for this site, then try again. Your console is still open here.');
      return;
    }

    popup.opener = null;
    popup.location.href = url;
    closeSession(id);
  }, [sessions, closeSession]);

  const value = useMemo(() => ({
    sessions,
    openSshSession,
    openVncSession,
    focusSession,
    minimizeSession,
    restoreSession,
    closeSession,
  }), [sessions, openSshSession, openVncSession, focusSession, minimizeSession, restoreSession, closeSession]);

  return (
    <ConsoleSessionsContext.Provider value={value}>
      {children}
      {portalReady && user && createPortal(
        <ConsoleSessionLayer
          sessions={sessions}
          focusSession={focusSession}
          minimizeSession={minimizeSession}
          restoreSession={restoreSession}
          closeSession={closeSession}
          moveSession={moveSession}
          tileSessions={tileSessions}
          popOutSession={popOutSession}
          noteUnsaved={noteUnsaved}
        />,
        document.body,
      )}
    </ConsoleSessionsContext.Provider>
  );
}

export function useConsoleSessions() {
  const context = useContext(ConsoleSessionsContext);
  if (!context) {
    throw new Error('useConsoleSessions must be used within a ConsoleSessionsProvider');
  }
  return context;
}

function ConsoleSessionLayer({
  sessions,
  focusSession,
  minimizeSession,
  restoreSession,
  closeSession,
  moveSession,
  tileSessions,
  popOutSession,
  noteUnsaved,
}) {
  const minimizedSessions = sessions.filter((session) => session.minimized);
  const liveCount = sessions.length - minimizedSessions.length;

  return (
    <div className="pointer-events-none fixed inset-0 z-40">
      {sessions.map((session, index) => (
        <ConsoleSessionWindow
          key={session.id}
          session={session}
          zIndex={40 + index}
          onFocus={focusSession}
          onMinimize={minimizeSession}
          onClose={closeSession}
          onMove={moveSession}
          onPopOut={popOutSession}
          onUnsaved={noteUnsaved}
        />
      ))}

      {(minimizedSessions.length > 0 || liveCount >= 2) && (
        <ConsoleSessionDock
          sessions={minimizedSessions}
          restoreSession={restoreSession}
          closeSession={closeSession}
          liveCount={liveCount}
          tileSessions={tileSessions}
        />
      )}
    </div>
  );
}

const KEYBOARD_MOVE_STEP = 20;
const ARROW_DELTAS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function clampWindowPosition(session, x, y) {
  const { width, height } = getViewport();
  return {
    x: clamp(x, 12, Math.max(12, width - session.width - 12)),
    y: clamp(y, 12, Math.max(12, height - session.height - 72)),
  };
}

function ConsoleSessionWindow({ session, zIndex, onFocus, onMinimize, onClose, onMove, onPopOut, onUnsaved }) {
  const windowRef = useRef(null);
  const noteUnsaved = useCallback((value) => onUnsaved(session.id, value), [onUnsaved, session.id]);
  const sizeRef = useRef({ width: session.width, height: session.height });
  sizeRef.current = { width: session.width, height: session.height };

  // Sync a native CSS resize (resize: both) back into session state so drag/tile clamping sees the new size.
  useEffect(() => {
    const el = windowRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      if (!width || !height) return; // hidden while minimized
      if (width !== sizeRef.current.width || height !== sizeRef.current.height) {
        onMove(session.id, { width, height });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [onMove, session.id]);

  const startDrag = useCallback((event) => {
    if (event.button !== 0) return;
    // Capturing the pointer would redirect the click away from title-bar buttons.
    if (event.target.closest('button, a, input, select, textarea')) return;
    const pointerId = event.pointerId;

    onFocus(session.id);

    const initialPointerX = event.clientX;
    const initialPointerY = event.clientY;
    const initialX = session.x;
    const initialY = session.y;

    const handleMove = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      onMove(session.id, clampWindowPosition(
        session,
        initialX + (moveEvent.clientX - initialPointerX),
        initialY + (moveEvent.clientY - initialPointerY),
      ));
    };

    const stopDrag = (upEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', stopDrag);
      document.removeEventListener('pointercancel', stopDrag);
      document.body.style.userSelect = '';
    };

    try { event.currentTarget.setPointerCapture(pointerId); } catch { /* pointer already gone */ }
    document.body.style.userSelect = 'none';
    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', stopDrag);
    document.addEventListener('pointercancel', stopDrag);
    event.preventDefault();
  }, [onFocus, onMove, session]);

  const handleMoveKey = useCallback((event) => {
    const delta = ARROW_DELTAS[event.key];
    if (!delta || event.target !== event.currentTarget) return;
    event.preventDefault();
    const step = event.shiftKey ? KEYBOARD_MOVE_STEP * 5 : KEYBOARD_MOVE_STEP;
    onMove(session.id, clampWindowPosition(session, session.x + delta[0] * step, session.y + delta[1] * step));
  }, [onMove, session]);

  return (
    <div
      ref={windowRef}
      className={`${session.minimized ? 'hidden' : 'flex'} pointer-events-auto fixed flex-col overflow-hidden resize border border-gray-700 bg-gray-900`}
      style={{
        left: `${session.x}px`,
        top: `${session.y}px`,
        width: `${session.width}px`,
        height: `${session.height}px`,
        minWidth: 'min(320px, calc(100vw - 16px))',
        minHeight: '240px',
        zIndex,
      }}
      onMouseDown={() => onFocus(session.id)}
    >
      <div
        className="flex shrink-0 cursor-move touch-none items-center justify-between gap-3 border-b border-gray-800 bg-gray-900 py-1 pl-3 pr-1 -outline-offset-2"
        onPointerDown={startDrag}
        onKeyDown={handleMoveKey}
        onFocus={() => onFocus(session.id)}
        tabIndex={0}
        role="group"
        aria-roledescription="movable window"
        aria-label={`Move ${consoleTitle(session)} window (arrow keys, Shift for larger steps)`}
      >
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-semibold text-gray-100">{consoleTitle(session)}</span>
          <span className="shrink-0 font-mono text-xs text-gray-400">{displayNode(session.vm.node)}/{session.vm.vmid}</span>
        </div>
        <div className="flex shrink-0 items-center">
          <IconButton label="Minimize" icon="M5 12h14" onClick={() => onMinimize(session.id)} />
          <IconButton label="Open in new tab" icon="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" onClick={() => onPopOut(session.id)} />
          <IconButton label="Close" icon="M6 18L18 6M6 6l12 12" onClick={() => onClose(session.id)} />
        </div>
      </div>

      <ErrorCallout error={session.popOutError} className="mx-4 my-2 shrink-0" />

      <div className="min-h-0 flex-1">
        {session.type === 'ssh' ? (
          <SSHSessionPanel vm={session.vm} visible={!session.minimized} files={session.files} onUnsaved={noteUnsaved} />
        ) : (
          <VNCSessionPanel vm={session.vm} visible={!session.minimized} />
        )}
      </div>
    </div>
  );
}

function ConsoleSessionDock({ sessions, restoreSession, closeSession, liveCount, tileSessions }) {
  return (
    <div className="pointer-events-auto fixed bottom-4 left-4 right-4 lg:left-[15.5rem] lg:right-auto lg:max-w-[calc(100vw-17rem)]">
      <section aria-label="Open consoles" className="inline-flex max-w-full flex-col gap-2 border border-gray-700 bg-gray-800 p-2">
        <div className="flex items-center justify-between gap-6 pl-2">
          <p className="text-[13px] text-gray-400">{[sessions.length > 0 && `${sessions.length} minimized`, liveCount > 0 && `${liveCount} open`].filter(Boolean).join(', ')}</p>
          {liveCount >= 2 && (
            <div className="flex items-center">
              {TILES.map(([mode, label, icon]) => <IconButton key={mode} label={label} icon={icon} onClick={() => tileSessions(mode)} />)}
            </div>
          )}
        </div>
        {sessions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {sessions.map((session) => (
              <div key={session.id} className="flex min-w-0 items-center border border-gray-700 bg-gray-900">
                <Button kind="quiet" onClick={() => restoreSession(session.id)}><span className="max-w-[12rem] truncate">{consoleTitle(session)}</span></Button>
                <IconButton label={`Close ${consoleTitle(session)}`} icon="M6 18L18 6M6 6l12 12" onClick={() => closeSession(session.id)} />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

const TILES = [
  ['grid', 'Grid', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  ['horizontal', 'Side by side', 'M3 3h8v18H3zM13 3h8v18h-8z'],
  ['vertical', 'Stacked', 'M3 3h18v8H3zM3 13h18v8H3z'],
];

function consoleTitle(session) {
  const base = `${session.type === 'ssh' ? 'SSH to' : 'VNC of'} ${session.vm.name || `VM ${session.vm.vmid}`}`;
  return session.instance > 1 ? `${base} #${session.instance}` : base;
}
