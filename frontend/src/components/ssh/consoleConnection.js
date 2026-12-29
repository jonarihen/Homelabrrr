import { CONNECTED, CONNECTING, CONNECTION_ERROR, DISCONNECTED } from '../../utils/consoleStatus.js';
import { stringToBase64Utf8 } from '../../utils/encoding.js';

const TMUX_TIMEOUT_MS = 15_000;
const MAX_QUEUED_INPUT = 64 * 1024;

function decode(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * One SSH connection to a VM, carrying any number of terminals ("channels").
 * "main" is the shell that opens with the connection. A connection cannot be
 * resumed: reconnecting means a new one with a fresh token.
 */
export function openConsoleConnection(token, { onStatus, onClosed }) {
  const channels = new Map(); // id → { listener, output, input, size, opened }
  const requests = new Map(); // tmux request id → { resolve, reject, timer }
  let nextRequest = 1;
  let status = CONNECTING;
  let ended = false;

  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${window.location.host}/api/ssh`, ['vmmgr-shell', `vmmgr-token-${token}`]);
  const post = (msg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };
  const channel = (id) => {
    if (!channels.has(id)) channels.set(id, { listener: null, output: [], input: '', size: null, opened: false });
    return channels.get(id);
  };
  const setStatus = (next, message = '') => {
    // The first bad news explains the rest: a socket always closes after an error.
    if (ended || status === CONNECTION_ERROR || status === DISCONNECTED) return;
    status = next;
    onStatus(next, message);
  };
  const postSize = (id) => {
    const { size } = channel(id);
    if (size) post({ type: 'resize', ch: id, ...size });
  };

  ws.onopen = () => postSize('main');
  ws.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    const id = msg.ch || 'main';
    if (msg.type === 'data') {
      const target = channel(id);
      const bytes = decode(msg.data);
      if (target.listener) target.listener(bytes);
      else target.output.push(bytes);
    } else if (msg.type === 'opened') {
      const target = channel(id);
      target.opened = true;
      if (target.input) post({ type: 'data', ch: id, data: stringToBase64Utf8(target.input) });
      target.input = '';
    } else if (msg.type === 'closed') {
      channels.delete(id);
      if (!ended) onClosed(id, msg.error || '');
    } else if (msg.type === 'tmux') {
      const request = requests.get(msg.id);
      if (!request) return;
      requests.delete(msg.id);
      clearTimeout(request.timer);
      if (msg.error) request.reject(new Error(msg.error));
      else request.resolve(msg);
    } else if (msg.type === 'status') {
      setStatus(msg.status === 'connected' ? CONNECTED : DISCONNECTED);
      // The size sent on open can arrive before the backend listens for it.
      if (msg.status === 'connected') postSize('main');
    } else if (msg.type === 'error') {
      setStatus(CONNECTION_ERROR, msg.error || 'The connection failed');
    }
  };
  ws.onclose = () => {
    setStatus(DISCONNECTED);
    for (const { reject, timer } of requests.values()) { clearTimeout(timer); reject(new Error('The connection closed')); }
    requests.clear();
  };
  ws.onerror = () => setStatus(CONNECTION_ERROR, 'The connection to the portal failed');

  return {
    /** Receive a channel's output (with whatever arrived before). Returns the undo. */
    listen(id, listener) {
      const target = channel(id);
      target.listener = listener;
      for (const bytes of target.output.splice(0)) listener(bytes);
      return () => { if (target.listener === listener) target.listener = null; };
    },
    // Typed before the shell is there: keep it, instead of losing the first keys.
    input(id, text) {
      const target = channel(id);
      if (target.opened) post({ type: 'data', ch: id, data: stringToBase64Utf8(text) });
      else if (target.input.length + text.length <= MAX_QUEUED_INPUT) target.input += text;
    },
    resize(id, cols, rows) {
      channel(id).size = { cols, rows };
      postSize(id);
    },
    /** kind: 'shell' | 'tmux' (with the session id). */
    open(id, { kind, session, mouse }) {
      const { size } = channel(id);
      post({ type: 'open', ch: id, kind, session, mouse, ...size });
    },
    close(id) { post({ type: 'close', ch: id }); },
    tmux(action, params = {}) {
      return new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) { reject(new Error('Not connected')); return; }
        const id = nextRequest++;
        const timer = setTimeout(() => { requests.delete(id); reject(new Error('The server did not answer')); }, TMUX_TIMEOUT_MS);
        requests.set(id, { resolve, reject, timer });
        post({ type: 'tmux', id, action, ...params });
      });
    },
    end() { ended = true; ws.close(); },
  };
}
