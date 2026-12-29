import { useParams, useNavigate } from 'react-router-dom';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import useVmName from '../hooks/useVmName.js';
import SSHSessionPanel from '../components/SSHSessionPanel.jsx';
import { displayNode } from '../utils/nodeRef.js';

export default function SSHPage() {
  const { node, vmid } = useParams();
  const vmName = useVmName(node, vmid);
  useDocumentTitle(`SSH - ${vmName}`);
  const navigate = useNavigate();

  const vm = { node, vmid: Number(vmid), nodeRef: node, name: vmName };

  return (
    <div className="h-screen bg-gray-950">
      <SSHSessionPanel
        vm={vm}
        leading={(
          <div className="mr-2 flex shrink-0 items-center gap-2 border-r border-gray-800 pr-3">
            <button type="button" onClick={() => navigate(-1)} aria-label="Back" className="p-1 text-gray-400 transition-colors hover:text-white">
              <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <span className="max-w-[10rem] truncate text-sm text-gray-200 sm:max-w-xs">{vmName}</span>
            <span className="hidden font-mono text-[11px] text-gray-400 md:inline">{displayNode(node)}/{vmid}</span>
          </div>
        )}
        trailing={(
          <button
            type="button"
            aria-label="Fullscreen"
            title="Fullscreen"
            onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}
            className="flex h-7 w-7 shrink-0 items-center justify-center text-gray-400 transition-colors hover:bg-gray-800 hover:text-white"
          >
            <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          </button>
        )}
      />
    </div>
  );
}
