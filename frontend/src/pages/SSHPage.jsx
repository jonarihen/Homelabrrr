import { useCallback, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import useUnsavedChangesGuard, { UNSAVED_FILE } from '../hooks/useUnsavedChangesGuard.js';
import useVmName from '../hooks/useVmName.js';
import SSHSessionPanel from '../components/SSHSessionPanel.jsx';
import { isConnected } from '../utils/consoleStatus.js';
import { displayNode } from '../utils/nodeRef.js';
import { usePhone, useUncovered } from '../utils/touchDevice.js';

const LEAVE = { title: 'Close this console?', message: 'Its shells will close. tmux sessions keep running on the server.', confirmLabel: 'Close console' };

export default function SSHPage() {
  const { node, vmid } = useParams();
  const vmName = useVmName(node, vmid);
  useDocumentTitle(`SSH - ${vmName}`);
  const navigate = useNavigate();
  const phone = usePhone();
  const uncovered = useUncovered();
  const [connected, setConnected] = useState(false);
  const onStatus = useCallback((status) => setConnected(isConnected(status)), []);
  const [unsaved, setUnsaved] = useState(false);
  // On a phone, Back is a swipe from the edge: too easy to end a session with.
  useUnsavedChangesGuard((phone && connected) || unsaved, unsaved ? UNSAVED_FILE : LEAVE);
  const [search] = useSearchParams();

  const vm = { node, vmid: Number(vmid), nodeRef: node, name: vmName };
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());

  return (
    <div className="h-dvh bg-gray-950" style={uncovered}>
      <SSHSessionPanel
        vm={vm}
        onStatus={onStatus}
        files={search.get('view') === 'files'}
        onUnsaved={setUnsaved}
        menu={document.fullscreenEnabled ? [{ label: 'Fullscreen', icon: FULLSCREEN, onSelect: fullscreen }] : []}
        leading={(
          <div className={phone ? 'flex h-11 max-w-[45vw] shrink-0 items-center border-r border-gray-800 pr-3' : 'mr-2 flex shrink-0 items-center gap-2 border-r border-gray-800 pr-3'}>
            <button type="button" onClick={() => navigate(-1)} aria-label="Back" className={`text-gray-400 transition-colors hover:text-white ${phone ? 'grid h-11 w-10 shrink-0 place-items-center' : 'p-1'}`}>
              <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <span className={`truncate text-gray-200 ${phone ? 'font-mono text-xs' : 'max-w-[10rem] text-sm sm:max-w-xs'}`}>{vmName}</span>
            {!phone && <span className="hidden font-mono text-[11px] text-gray-400 md:inline">{displayNode(node)}/{vmid}</span>}
          </div>
        )}
        trailing={(
          <button
            type="button"
            aria-label="Fullscreen"
            title="Fullscreen"
            onClick={fullscreen}
            className="flex h-7 w-7 shrink-0 items-center justify-center text-gray-400 transition-colors hover:bg-gray-800 hover:text-white"
          >
            <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d={FULLSCREEN} /></svg>
          </button>
        )}
      />
    </div>
  );
}
const FULLSCREEN = 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5';
