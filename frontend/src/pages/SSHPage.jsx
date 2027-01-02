import { useCallback, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import useUnsavedChangesGuard, { CLOSE_CONSOLE, UNSAVED_FILE } from '../hooks/useUnsavedChangesGuard.js';
import useVmName from '../hooks/useVmName.js';
import { BarIcon, BarTitle } from '../components/ssh/bar.jsx';
import SSHSessionPanel from '../components/SSHSessionPanel.jsx';
import { isConnected } from '../utils/consoleStatus.js';
import { displayNode } from '../utils/nodeRef.js';
import { usePhone, useUncovered } from '../utils/touchDevice.js';

export default function SSHPage() {
  const { node, vmid } = useParams();
  const vmName = useVmName(node, vmid);
  useDocumentTitle(`SSH to ${vmName}`);
  const navigate = useNavigate();
  const phone = usePhone();
  const uncovered = useUncovered();
  const [connected, setConnected] = useState(false);
  const onStatus = useCallback((status) => setConnected(isConnected(status)), []);
  const [unsaved, setUnsaved] = useState(false);
  // On a phone, Back is a swipe from the edge: too easy to end a session with.
  useUnsavedChangesGuard((phone && connected) || unsaved, unsaved ? UNSAVED_FILE : CLOSE_CONSOLE);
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
        leading={<BarTitle phone={phone} name={vmName} detail={`${displayNode(node)}/${vmid}`} onBack={() => navigate(-1)} />}
        trailing={<BarIcon label="Fullscreen" icon={FULLSCREEN} onClick={fullscreen} />}
      />
    </div>
  );
}

const FULLSCREEN = 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5';
