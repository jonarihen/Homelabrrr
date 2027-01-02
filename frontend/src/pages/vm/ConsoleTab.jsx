import { useCallback, useEffect, useState } from 'react';
import SSHSessionPanel from '../../components/SSHSessionPanel.jsx';
import VNCSessionPanel from '../../components/VNCSessionPanel.jsx';
import { Button, Panel, Row, Rows } from '../../components/sections.jsx';
import useUnsavedChangesGuard, { CLOSE_CONSOLE, UNSAVED_FILE } from '../../hooks/useUnsavedChangesGuard.js';
import { CONNECTING, CONNECTION_LOST, isConnected } from '../../utils/consoleStatus.js';
import { usePhone } from '../../utils/touchDevice.js';

const KINDS = [
  { key: 'vnc', label: 'VNC', about: 'The VM\'s own screen and keyboard. Works without a network.' },
  { key: 'ssh', label: 'SSH', about: 'A shell over the network' },
];

// The console inside the page. A session stays open while you look at other
// tabs; `visible` only says whether it is on screen. `view` is the kind the
// address asks for, if any. `onLive` hears whether leaving the page would end a
// console. `onWindow(kind, true)` opens another one as a window.
export default function ConsoleTab({ vm, base, visible, running, onStart, busy, onWindow, onLive, page, view, onView }) {
  const asked = KINDS.some((item) => item.key === view) ? view : '';
  const phone = usePhone();
  const [kind, setKind] = useState(asked || 'vnc');
  useEffect(() => { if (visible && asked) setKind(asked); }, [visible, asked]);
  // Nothing connects before it is looked at for the first time.
  const [opened, setOpened] = useState({});
  useEffect(() => { if (visible && running && !phone) setOpened((current) => (current[kind] ? current : { ...current, [kind]: true })); }, [visible, running, phone, kind]);
  const [shells, setShells] = useState(false);
  const [screen, setScreen] = useState(false);
  // The portal keeps the shells while a connection is lost and comes back.
  const noteShells = useCallback((status) => setShells((now) => (status === CONNECTING ? now : isConnected(status) || status === CONNECTION_LOST)), []);
  const noteScreen = useCallback((status) => setScreen(isConnected(status)), []);
  useEffect(() => { onLive(shells || screen); }, [shells, screen, onLive]);
  useEffect(() => { if (!running) { setOpened({}); setShells(false); setScreen(false); } }, [running]);
  const [unsaved, setUnsaved] = useState(false);
  // The screen of a VM stays as it is without a viewer, so only shells are worth a question.
  useUnsavedChangesGuard(unsaved || shells, unsaved ? UNSAVED_FILE : CLOSE_CONSOLE, (next) => next.state?.deleted || `${next.pathname}/`.startsWith(`${base}/`));

  if (!running) {
    return (
      <Panel className={visible ? '' : 'hidden'}>
        <p className="text-sm text-gray-300">The VM is not running, so there is nothing to connect to.</p>
        <Button kind="primary" onClick={onStart} disabled={busy} className="mt-3">Start VM</Button>
      </Panel>
    );
  }
  // Between the page around it and an on-screen keyboard there would be a few
  // lines left. One that is already open stays, whichever way the phone is turned.
  if (phone && !Object.keys(opened).length) {
    return (
      <div className={visible ? '' : 'hidden'}>
        <Rows>
          {[...KINDS].reverse().map((item) => <Row key={item.key} title={item.label} about={item.about}><Button kind={item.key === 'ssh' ? 'primary' : 'plain'} onClick={() => onWindow(item.key)}>Open {item.label}</Button></Row>)}
          <Row title="Files" about="Look at, edit, upload and download files. Signs in like SSH."><Button onClick={() => onWindow('files')}>Open Files</Button></Row>
        </Rows>
      </div>
    );
  }
  return (
    <div className={`h-[calc(100dvh-13rem)] min-h-96 flex-col border border-gray-800 ${visible ? 'flex' : 'hidden'}`}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-800 bg-gray-900 px-3 py-1.5">
        <div role="group" aria-label="Kind of console" className="flex bg-gray-800/50 p-0.5">
          {KINDS.map((item) => (
            <button key={item.key} type="button" aria-pressed={kind === item.key} title={item.about} onClick={() => { setKind(item.key); onView(item.key); }} className={`px-3 py-1 text-xs transition-colors ${kind === item.key ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white'}`}>{item.label}</button>
          ))}
        </div>
        <span className="hidden text-xs text-gray-400 md:inline">{KINDS.find((item) => item.key === kind).about}</span>
        <div className="flex-1" />
        <button type="button" onClick={() => onWindow(kind, true)} title="Opens another console, which stays open while you use the rest of the portal" className="text-xs text-gray-400 hover:text-white">Open as window</button>
        <a href={page(kind)} target="_blank" rel="noopener noreferrer" className="text-xs text-gray-400 hover:text-white">Open in new tab</a>
      </div>
      <div className="relative min-h-0 flex-1">
        {KINDS.map((item) => opened[item.key] && (
          <div key={item.key} className={`absolute inset-0 ${kind === item.key ? '' : 'invisible'}`}>
            {item.key === 'ssh' ? <SSHSessionPanel vm={vm} visible={visible && kind === 'ssh'} onUnsaved={setUnsaved} onStatus={noteShells} /> : <VNCSessionPanel vm={vm} visible={visible && kind === 'vnc'} onStatus={noteScreen} />}
          </div>
        ))}
      </div>
    </div>
  );
}
