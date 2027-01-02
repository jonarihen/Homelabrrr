import { useEffect, useRef, useState } from 'react';
import api from '../api.js';
import { routeNode } from '../utils/nodeRef.js';
import useVncScreen from '../hooks/useVncScreen.js';
import { CONNECTING, CONNECTED, DISCONNECTED, CONNECTION_LOST, isConnected } from '../utils/consoleStatus.js';
import VncBar, { VncAway, useVncPaste } from './VncBar.jsx';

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
  const vmNode = routeNode(vm);
  const containerRef = useRef(null);
  const rfbRef = useRef(null);
  const resizeObserverRef = useRef(null);
  const refreshTimerRef = useRef(null);
  const [status, setStatus] = useState(CONNECTING);
  useEffect(() => { onStatus?.(status); }, [status, onStatus]);
  const [error, setError] = useState('');
  const pasteStopRef = useRef(false);
  const [paste, pasting, pasteDialog] = useVncPaste(rfbRef, () => pasteStopRef.current);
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
          setError(e.response?.data?.error || e.message || 'Could not connect');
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

  // Covers a dropped socket and a ticket that could not be had.
  const reconnect = () => setAttempt((n) => n + 1);
  const vnc = { paste, pasting, ctrlAltDel: () => rfbRef.current?.sendCtrlAltDel(), refresh: () => forceFullRefresh(rfbRef.current) };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <VncBar status={status} screen={screen} vnc={vnc} />
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black -outline-offset-1 outline-orange-600 focus-within:outline-1">
        {/* Always mounted: a reconnect needs this element to attach the new RFB
            to, and it is gone by the time the effect runs if we swap it out for
            the error state. */}
        <div ref={containerRef} className="w-full h-full" />
        <VncAway status={status} error={error} onReconnect={reconnect} />
      </div>
      {pasteDialog}
    </div>
  );
}
