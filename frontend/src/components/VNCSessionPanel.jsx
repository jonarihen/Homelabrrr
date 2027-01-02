import { useEffect, useRef, useState } from 'react';
import api from '../api.js';
import { routeNode } from '../utils/nodeRef.js';
import { readClipboardText, typeIntoVnc } from '../utils/vncPaste.js';
import { useConfirm } from '../contexts/FeedbackContext.jsx';
import useVncScreen from '../hooks/useVncScreen.js';
import VncTyping, { keepTyping } from './VncTyping.jsx';
import {
  CONNECTING, CONNECTED, DISCONNECTED, CONNECTION_LOST,
  canReconnect, isConnected,
} from '../utils/consoleStatus.js';

// Preload noVNC RFB module so it's cached before we request a VNC ticket.
// Proxmox VNC proxies time out quickly (~10s), so the import must not delay
// the WebSocket connection.
const rfbModulePromise = import('@novnc/novnc');

function forceFullRefresh(rfb) {
  if (!rfb) return;

  try {
    rfb._sendFramebufferUpdateRequest(0, 0, rfb._fb_width || 1024, rfb._fb_height || 768, false);
  } catch {
    const el = rfb._target;
    if (el) {
      el.dispatchEvent(new Event('resize'));
    }
  }
}

export default function VNCSessionPanel({ vm, visible = true, onStatus }) {
  const confirm = useConfirm();
  const vmNode = routeNode(vm);
  const containerRef = useRef(null);
  const rfbRef = useRef(null);
  const resizeObserverRef = useRef(null);
  const refreshTimerRef = useRef(null);
  const [status, setStatus] = useState(CONNECTING);
  useEffect(() => { onStatus?.(status); }, [status, onStatus]);
  const [error, setError] = useState('');
  const [pasting, setPasting] = useState(false);
  const pasteStopRef = useRef(false);
  // Bumping this re-runs the connect effect, which mints a fresh VNC ticket —
  // the old one is single-use and already consumed by the dead connection.
  const [attempt, setAttempt] = useState(0);
  const screen = useVncScreen(containerRef, { connected: isConnected(status), visible, name: vm.name || `VM ${vm.vmid}` });

  useEffect(() => {
    let cancelled = false;
    pasteStopRef.current = false;
    setStatus(CONNECTING);
    setError('');

    async function connect() {
      try {
        // Load RFB module first (cached via preload) — no server-side state created.
        // Only request the VNC ticket after, so the Proxmox proxy doesn't time out
        // waiting for us to finish the import.
        const { default: RFB } = await rfbModulePromise;
        if (cancelled) { console.warn('[VNC] cancelled after RFB import'); return; }
        if (!containerRef.current) { console.warn('[VNC] containerRef null'); return; }

        const { data } = await api.post(`/vms/${vmNode}/${vm.vmid}/vnc-ticket`);
        if (cancelled) { console.warn('[VNC] cancelled after ticket'); return; }

        const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const wsUrl = `${proto}://${window.location.host}/api/vnc`;

        console.log('[VNC] creating authenticated RFB session');

        const rfb = new RFB(containerRef.current, wsUrl, {
          credentials: { password: data.ticket },
          wsProtocols: ['binary', `vmmgr-token-${data.token}`],
        });

        rfb.scaleViewport = true;
        rfb.resizeSession = false;

        rfb.addEventListener('connect', () => {
          console.log('[VNC] RFB connected');
          setStatus(CONNECTED);
          refreshTimerRef.current = window.setTimeout(() => forceFullRefresh(rfb), 500);
        });
        rfb.addEventListener('disconnect', (e) => {
          console.warn('[VNC] RFB disconnect, clean:', e.detail.clean);
          setStatus(e.detail.clean ? DISCONNECTED : CONNECTION_LOST);
        });

        rfbRef.current = rfb;

        const resizeObserver = new ResizeObserver(() => {
          window.clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = window.setTimeout(() => forceFullRefresh(rfbRef.current), 120);
        });
        resizeObserver.observe(containerRef.current);
        resizeObserverRef.current = resizeObserver;
      } catch (e) {
        if (!cancelled) {
          setStatus(CONNECTION_LOST);
          setError(e.response?.data?.error || e.message || 'Failed to connect');
        }
      }
    }

    connect();

    return () => {
      cancelled = true;
      pasteStopRef.current = true;
      window.clearTimeout(refreshTimerRef.current);
      resizeObserverRef.current?.disconnect();
      rfbRef.current?.disconnect();
      rfbRef.current = null;
    };
  }, [vmNode, vm.vmid, attempt]);

  useEffect(() => {
    if (!visible || !rfbRef.current) return undefined;

    const timer = window.setTimeout(() => forceFullRefresh(rfbRef.current), 100);
    return () => window.clearTimeout(timer);
  }, [visible]);

  const sendCtrlAltDel = () => rfbRef.current?.sendCtrlAltDel();
  const refresh = () => forceFullRefresh(rfbRef.current);
  const reconnect = () => setAttempt((n) => n + 1);

  // A failed ticket request leaves `status` dead too, so this covers both the
  // "socket dropped" and "never got off the ground" cases.
  const showReconnect = canReconnect(status);

  const pasteClipboard = async () => {
    const rfb = rfbRef.current;
    if (!rfb || pasting) return;
    const text = await readClipboardText();
    if (!text) return;
    if (text.length > 2000 && !await confirm(`Type all ${text.length} clipboard characters into the VM?`)) return;
    setPasting(true);
    try {
      await typeIntoVnc(rfb, text, { shouldStop: () => pasteStopRef.current || rfbRef.current !== rfb });
    } finally {
      setPasting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div onMouseDown={keepTyping(screen)} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5 border-b border-gray-700 bg-gray-900 shrink-0">
        <span className={`text-xs px-2 py-0.5 rounded ${
          isConnected(status) ? 'bg-green-900 text-green-300' : 'bg-gray-800 text-gray-400'
        }`}>{status}</span>

        {showReconnect && (
          <button
            type="button"
            onClick={reconnect}
            className="text-xs px-3 py-1 rounded btn-primary font-medium"
            title="Request a new console ticket and reconnect"
          >
            Reconnect
          </button>
        )}

        <button
          type="button"
          onClick={pasteClipboard}
          disabled={pasting || !isConnected(status)}
          className="text-xs px-3 py-1 rounded bg-gray-700 hover:bg-gray-600 text-gray-300 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          title="Type clipboard text into the VM as keystrokes"
        >
          {pasting ? 'Typing…' : 'Paste'}
        </button>

        <button
          type="button"
          onClick={sendCtrlAltDel}
          className="text-xs px-3 py-1 rounded bg-gray-700 hover:bg-gray-600 text-gray-300 hover:text-white transition-colors"
        >
          Ctrl+Alt+Del
        </button>

        <button
          type="button"
          onClick={refresh}
          className="text-xs px-3 py-1 rounded bg-gray-700 hover:bg-gray-600 text-gray-300 hover:text-white transition-colors"
          title="Request full screen refresh"
        >
          Refresh
        </button>
        {isConnected(status) && <VncTyping {...screen} />}
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-black -outline-offset-1 outline-orange-600 focus-within:outline-1">
        {/* Always mounted: a reconnect needs this element to attach the new RFB
            to, and it is gone by the time the effect runs if we swap it out for
            the error state. */}
        <div ref={containerRef} className="w-full h-full" />

        {!isConnected(status) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 text-sm">
            <span className={error ? 'text-red-400' : 'text-gray-400'}>{error || status}</span>
            {showReconnect && (
              <button
                type="button"
                onClick={reconnect}
                className="text-xs px-4 py-2 rounded bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white transition-colors"
              >
                Reconnect
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
