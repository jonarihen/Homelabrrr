import { CONNECTED, CONNECTING, CONNECTION_ERROR, CONNECTION_LOST, DISCONNECTED } from '../../utils/consoleStatus.js';
import { stringToBase64Utf8 } from '../../utils/encoding.js';

const TMUX_TIMEOUT_MS = 15_000;
const MAX_QUEUED_INPUT = 64 * 1024;
const PING_TIMEOUT_MS = 4000;
// Tells the portal to keep the shells: this socket is dead, we are coming back.
const GIVE_UP_SOCKET = 4000;

function decode(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * One SSH connection to a VM, carrying any number of terminals ("channels").
 * "main" is the shell that opens with the connection.
 *
 * When the socket breaks off, the portal keeps the shells for a while. `handover`
 * then has what the next connection needs to pick them up: pass it as `from`,
 * with a token that was requested for its `id`. Status CONNECTION_LOST means that
 * this is possible; after any other end only a fresh connection helps.
 */
export function openConsoleConnection(token, { onStatus, onClosed, from }) {
  const channels = new Map(); // id → { listener, output, input, size, opened, received }
  let resumeId = from?.id;
  let resumed = null; // the ids of the terminals that were picked up, once connected
  let whenConnected = [];
  let pingTimer = null;
  const requests = new Map(); // tmux request id → { resolve, reject, timer }
  let nextRequest = 1;
  let asking = Promise.resolve();
  let status = CONNECTING;
  let ended = false;

  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${window.location.host}/api/ssh`, ['vmmgr-shell', `vmmgr-token-${token}`]);
  const post = (msg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };
  const channel = (id) => {
    if (!channels.has(id)) channels.set(id, { listener: null, output: [], input: '', size: null, opened: false, received: from?.received[id] ?? 0 });
    return channels.get(id);
  };
  const setOpened = (id) => {
    const target = channel(id);
    target.opened = true;
    if (target.input) post({ type: 'data', ch: id, data: stringToBase64Utf8(target.input) });
    target.input = '';
  };
  const setStatus = (next, message = '', code = '') => {
    // The first bad news explains the rest: a socket always closes after an error.
    if (ended || status === CONNECTION_ERROR || status === CONNECTION_LOST || status === DISCONNECTED) return;
    status = next;
    onStatus(next, message, code);
  };
  const postSize = (id) => {
    const { size } = channel(id);
    if (size) post({ type: 'resize', ch: id, ...size });
  };

  ws.onopen = () => postSize('main');
  ws.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    clearTimeout(pingTimer); // anything at all proves that it is alive
    pingTimer = null;
    const id = msg.ch || 'main';
    if (msg.type === 'data') {
      const target = channel(id);
      const bytes = decode(msg.data);
      // After a gap the portal says where it is; counting would stay behind.
      target.received = msg.total ?? target.received + bytes.length;
      if (target.listener) target.listener(bytes);
      else target.output.push(bytes);
    } else if (msg.type === 'opened') {
      setOpened(id);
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
      if (msg.status !== 'connected') { setStatus(DISCONNECTED); return; }
      resumeId = msg.resume;
      resumed = msg.resumed || [];
      for (const tell of whenConnected.splice(0)) tell();
      setStatus(CONNECTED);
      if (msg.resumed) post({ type: 'resume', received: Object.fromEntries(resumed.map((ch) => [ch, channel(ch).received])) });
      for (const ch of resumed) { setOpened(ch); postSize(ch); }
      // The size sent on open can arrive before the backend listens for it.
      if (!msg.resumed) postSize('main');
    } else if (msg.type === 'error') {
      setStatus(CONNECTION_ERROR, msg.error || 'The connection failed', msg.code);
    }
  };
  const lost = () => {
    clearTimeout(pingTimer);
    // Without the shells of an earlier connection there is nothing to come back to.
    setStatus(resumeId ? CONNECTION_LOST : DISCONNECTED);
    for (const { reject, timer } of requests.values()) { clearTimeout(timer); reject(new Error('The connection closed')); }
    requests.clear();
  };
  ws.onclose = lost;
  ws.onerror = () => (resumeId ? lost() : setStatus(CONNECTION_ERROR, 'The connection to the portal failed'));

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
    // One at a time: the portal refuses a second request while the first one runs.
    tmux(action, params = {}) {
      const ask = () => new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) { reject(new Error('Not connected')); return; }
        const id = nextRequest++;
        const timer = setTimeout(() => { requests.delete(id); reject(new Error('The server did not answer')); }, TMUX_TIMEOUT_MS);
        requests.set(id, { resolve, reject, timer });
        post({ type: 'tmux', id, action, ...params });
      });
      const answer = asking.then(ask, ask);
      asking = answer;
      return answer;
    },
    /** Runs once connected, with whether this terminal went on where it was. */
    onConnected(id, listener) {
      const tell = () => listener(resumed.includes(id));
      if (resumed) { tell(); return () => {}; }
      whenConnected.push(tell);
      return () => { whenConnected = whenConnected.filter((other) => other !== tell); };
    },
    get resumed() { return resumed || []; },
    get handover() {
      return resumeId ? { id: resumeId, opened: [...(from?.opened || []), ...[...channels].filter(([, { opened }]) => opened).map(([id]) => id)], received: { ...from?.received, ...Object.fromEntries([...channels].map(([id, { received }]) => [id, received])) } } : null;
    },
    // After the browser slept, a socket can look open and be long gone.
    check() {
      if (ws.readyState !== WebSocket.OPEN || pingTimer || !resumeId) return;
      post({ type: 'ping' });
      pingTimer = setTimeout(() => { lost(); ws.close(GIVE_UP_SOCKET); }, PING_TIMEOUT_MS);
    },
    end() { ended = true; clearTimeout(pingTimer); ws.close(); },
  };
}
