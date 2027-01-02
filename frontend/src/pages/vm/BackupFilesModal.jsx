import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Modal from '../../components/Modal.jsx';
import { Button, TextButton } from '../../components/sections.jsx';
import { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { fmt } from './format.js';

const opens = (item) => item.type === 'd' || item.type === 'v' || item.leaf === 0;

/** The files in a backup, to look at and download one without restoring the VM. */
export default function BackupFilesModal({ base, backup, title, onClose }) {
  const [trail, setTrail] = useState([]); // the folders gone into: { filepath, label }
  const [files, setFiles] = useState(null); // null while loading
  const [error, setError] = useState('');
  const archive = `${backup.storage}/${backup.volid}`;
  const filepath = trail.at(-1)?.filepath ?? '/';

  const load = useCallback((path, signal) => api.get(`${base}/backup-files/${archive}`, { params: { filepath: path }, signal })
    .then(({ data }) => setFiles(Array.isArray(data) ? data : []), (err) => {
      if (signal.aborted) return;
      setFiles([]);
      setError(err.response?.data?.error || 'Could not read the files. Not every kind of backup can be looked into.');
    }), [base, archive]);
  useEffect(() => {
    const controller = new AbortController();
    setFiles(null);
    setError('');
    load(filepath, controller.signal);
    return () => controller.abort();
  }, [load, filepath]);

  const download = ({ filepath: path, type }) => window.open(`/api${base}/backup-download/${archive}?${new URLSearchParams({ filepath: path, type: type || '' })}`, '_blank');

  return (
    <Modal title={title} size="lg" onClose={onClose}>
      <div className="space-y-3 p-5">
        <nav aria-label="Folder" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-[13px]">
          {[{ label: 'Disks' }, ...trail].map((folder, depth) => (
            <span key={folder.filepath ?? ''} className="flex items-center gap-x-1.5">
              {depth > 0 && <span aria-hidden="true" className="text-gray-500">/</span>}
              {depth === trail.length ? <span aria-current="page" className="break-all text-gray-100">{folder.label}</span>
                : <TextButton className="break-all" onClick={() => setTrail(trail.slice(0, depth))}>{folder.label}</TextButton>}
            </span>
          ))}
        </nav>
        {!files ? <Loading label="Reading the files…" /> : error ? <ErrorCallout error={error} /> : (
          <Table
            label="Files in the backup" rows={files} rowKey={(item) => item.filepath || item.text}
            columns={[
              { key: 'text', title: 'Name', mono: true, render: (item) => {
                const name = item.text || item.filepath;
                return <>
                  {opens(item) ? <TextButton className="text-left" onClick={() => setTrail([...trail, { filepath: item.filepath, label: name }])}>{name}</TextButton> : name}
                  {item.type === 'v' && <Tag className="ml-2 font-sans">disk</Tag>}
                </>;
              } },
              { key: 'size', title: 'Size', align: 'right', mono: true, render: (item) => (item.size ? fmt(item.size) : '') },
            ]}
            actions={(item) => item.type !== 'v' && <Button size="small" onClick={() => download(item)} aria-label={`Download ${item.text || item.filepath}`} title={opens(item) ? 'As an archive' : undefined}>Download</Button>}
            empty={<Empty title="This folder is empty" />}
          />
        )}
      </div>
    </Modal>
  );
}
