import { useEffect, useRef, useState } from 'react';
import { formatSize } from '../../utils/fileList.js';
import { Button } from '../sections.jsx';
import { FileView } from './FileEditor.jsx';

/** An image from the server. As the source of an <img>, an SVG cannot run anything. */
export default function ImagePreview({ file, active, onClose, onDownload }) {
  const [url, setUrl] = useState('');
  const [broken, setBroken] = useState(false);
  const [size, setSize] = useState('');
  const view = useRef(null);
  useEffect(() => {
    const made = URL.createObjectURL(file.blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file.blob]);
  useEffect(() => { if (active) view.current.focus({ preventScroll: true }); }, [active]);
  return (
    <FileView
      name={file.name} path={file.path} status={[size, formatSize(file.blob.size)].filter(Boolean).join(', ')} onClose={onClose}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
      actions={<Button onClick={onDownload}>Download</Button>}
    >
      <div ref={view} tabIndex={-1} className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 outline-none!">
        {broken ? <p className="text-sm text-gray-400">The browser cannot show this image. Download it to look at it.</p>
          : url && <img src={url} alt={file.name} onError={() => setBroken(true)} onLoad={({ target }) => { if (target.naturalWidth) setSize(`${target.naturalWidth} × ${target.naturalHeight}`); }} className="max-h-full max-w-full object-contain" />}
      </div>
    </FileView>
  );
}
