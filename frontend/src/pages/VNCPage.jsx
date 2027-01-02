import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import useVmName from '../hooks/useVmName.js';
import api from '../api.js';
import { displayNode } from '../utils/nodeRef.js';
import { MoreMenu } from '../components/ActionMenu.jsx';
import { BarIcon, BarTitle } from '../components/ssh/bar.jsx';
import Status from '../components/Status.jsx';
import VncBar, { VncAway, useVncPaste } from '../components/VncBar.jsx';
import VncKeys from '../components/VncKeys.jsx';
import useVncScreen from '../hooks/useVncScreen.js';
import { isTouch, usePhone, useTouch, useUncovered } from '../utils/touchDevice.js';
import { CONNECTING, CONNECTED, DISCONNECTED, CONNECTION_LOST, consoleTone, isConnected } from '../utils/consoleStatus.js';

// Preload noVNC — Proxmox VNC proxies time out quickly
const rfbModulePromise = import('@novnc/novnc');

function forceFullRefresh(rfb) {
  if (!rfb) return;
  try {
    rfb._sendFramebufferUpdateRequest(0, 0, rfb._fb_width || 1024, rfb._fb_height || 768, false);
  } catch {
    const el = rfb._target;
    if (el) el.dispatchEvent(new Event('resize'));
  }
}

export default function VNCPage() {
  const { node, vmid } = useParams();
  const vmName = useVmName(node, vmid);
  useDocumentTitle(`VNC of ${vmName}`);
  const navigate = useNavigate();
  const containerRef = useRef(null);
  const rfbRef = useRef(null);
  const [status, setStatus] = useState(CONNECTING);
  const [error, setError] = useState('');
  const pasteStopRef = useRef(false);
  const [paste, pasting, pasteDialog] = useVncPaste(rfbRef, () => pasteStopRef.current);
  // Bumping this re-runs the connect effect for a fresh (single-use) ticket.
  const [attempt, setAttempt] = useState(0);
  const reconnect = () => setAttempt((n) => n + 1);
  const phone = usePhone();
  const touch = useTouch();
  const uncovered = useUncovered();
  const screen = useVncScreen(containerRef, { connected: isConnected(status), name: vmName });

  useEffect(() => {
    let cancelled = false;
    pasteStopRef.current = false;
    setStatus(CONNECTING);
    setError('');

    async function connect() {
      try {
        const { default: RFB } = await rfbModulePromise;
        if (cancelled || !containerRef.current) return;

        const { data } = await api.post(`/vms/${node}/${vmid}/vnc-ticket`);
        if (cancelled) return;

        const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const wsUrl = `${proto}://${window.location.host}/api/vnc`;

        const rfb = new RFB(containerRef.current, wsUrl, {
          credentials: { password: data.ticket },
          wsProtocols: ['binary', `vmmgr-token-${data.token}`],
        });

        rfb.scaleViewport  = true;
        // A phone would shrink the VM's desktop to its own size, again each time
        // the keyboard opens, and a tap on the picture would close the keyboard.
        rfb.resizeSession  = !isTouch();
        rfb.focusOnClick   = !isTouch();

        rfb.addEventListener('connect', () => {
          setStatus(CONNECTED);
          setTimeout(() => forceFullRefresh(rfb), 500);
        });
        rfb.addEventListener('disconnect', (e) => {
          setStatus(e.detail.clean ? DISCONNECTED : CONNECTION_LOST);
        });

        rfbRef.current = rfb;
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
      rfbRef.current?.disconnect();
      rfbRef.current = null;
    };
  }, [node, vmid, attempt]);

  const fullscreen = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen();
    else document.exitFullscreen();
  };
  const ctrlAltDel = () => rfbRef.current?.sendCtrlAltDel();
  const refresh = () => forceFullRefresh(rfbRef.current);
  const title = <BarTitle phone={phone} name={vmName} detail={`${displayNode(node)}/${vmid}`} onBack={() => navigate(-1)} />;
  const actions = [
    { label: 'Ctrl+Alt+Del', icon: 'M4 7h16v10H4zM8 11h8', disabled: !isConnected(status), onSelect: ctrlAltDel },
    { label: 'Refresh the picture', icon: 'M4 12a8 8 0 0114-5l2 2M20 5v4h-4M20 12a8 8 0 01-14 5l-2-2M4 19v-4h4', onSelect: refresh },
    ...(document.fullscreenEnabled ? [{ label: 'Fullscreen', icon: FULLSCREEN, onSelect: fullscreen }] : []),
  ];

  return (
    <div className="flex h-dvh flex-col bg-black" style={uncovered}>
      {phone ? (
        <div className="flex h-11 shrink-0 items-center border-b border-gray-800 bg-gray-900">
          {title}
          <span role="status" className="flex min-w-0 flex-1 px-3"><Status tone={consoleTone(status)}>{status}</Status></span>
          <MoreMenu items={actions} />
        </div>
      ) : <VncBar status={status} screen={screen} vnc={{ paste, pasting, ctrlAltDel, refresh }} leading={title} trailing={<BarIcon label="Fullscreen" icon={FULLSCREEN} onClick={fullscreen} />} />}

      <div className="relative min-h-0 flex-1 -outline-offset-1 outline-orange-600 focus-within:outline-1">
        {/* Always mounted: a reconnect attaches the new RFB to this element, so
            it must not be swapped out for the error state. */}
        <div ref={containerRef} className="w-full h-full" />
        <VncAway status={status} error={error} onReconnect={reconnect} />
      </div>
      {touch && <VncKeys rfb={rfbRef} onPaste={paste} />}
      {pasteDialog}
    </div>
  );
}

const FULLSCREEN = 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5';
