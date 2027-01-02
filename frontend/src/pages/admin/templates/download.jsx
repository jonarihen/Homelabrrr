// What the cloud images and the ISO images have in common: a file that Proxmox
// downloads from an address onto a storage of a node.
import { useEffect, useState } from 'react';
import api from '../../../api.js';
import Callout from '../../../components/Callout.jsx';
import Field, { Input, Select } from '../../../components/Field.jsx';
import Status from '../../../components/Status.jsx';
import { displayNode, routeNode } from '../../../utils/nodeRef.js';

const STATES = { ready: ['ok', 'Ready'], downloading: ['busy', 'Downloading'], templating: ['busy', 'Making a template'], error: ['danger', 'Failed'] };
export function FileStatus({ status }) {
  const [tone, label] = STATES[status] || ['danger', status];
  return <Status tone={tone}>{label}</Status>;
}

/** The name of the file, with what went wrong or is being done under it. */
export const FileName = ({ file, children }) => <>
  {file.name}
  {file.status_detail && <span className={`mt-0.5 block text-xs font-normal ${file.status === 'error' ? 'text-red-400' : 'text-gray-400'}`}>{file.status_detail}</span>}
  {children}
</>;

export function fileSize(bytes) {
  if (!bytes) return null;
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

export function useNodes() {
  const [nodes, setNodes] = useState([]);
  useEffect(() => { api.get('/provision/nodes').then(({ data }) => setNodes(data)).catch(() => {}); }, []);
  return nodes;
}

/** The storages of a node, or null while they are being looked up. */
export function useStorages(node) {
  const [found, setFound] = useState({ node: '', storages: null });
  useEffect(() => {
    if (!node) return undefined;
    let current = true;
    const done = (storages) => { if (current) setFound({ node, storages }); };
    api.get(`/provision/nodes/${node}/storages`).then(({ data }) => done(data)).catch(() => done([]));
    return () => { current = false; };
  }, [node]);
  return found.node === node ? found.storages : null;
}
export const holding = (storages, content) => (storages || []).filter((storage) => storage.content?.includes(content));

export const NodeOptions = ({ nodes }) => nodes.map((node) => <option key={routeNode(node)} value={routeNode(node)}>{displayNode(node.node)}{node.hostName ? ` (${node.hostName})` : ''}</option>);
export const StorageOptions = ({ storages }) => storages.map((storage) => <option key={storage.storage} value={storage.storage}>{storage.storage} ({storage.type})</option>);

/**
 * The fields of a download. `content` is what the storage must take, as Proxmox
 * calls it, and `contentName` the same in its own web interface.
 */
export function DownloadFields({ form, setForm, presets, storages, content, contentName, kind, urlExample, nameExample, children }) {
  const nodes = useNodes();
  const usable = holding(storages, content);
  const set = (patch) => setForm((old) => ({ ...old, ...patch }));
  const text = (key) => ({ value: form[key], onChange: (event) => set({ [key]: event.target.value }) });

  // Another node has other storages: keep the one that was chosen if it is there too.
  useEffect(() => {
    if (!storages) return;
    const there = holding(storages, content);
    setForm((old) => (there.some((storage) => storage.storage === old.storage) ? old : { ...old, storage: there[0]?.storage || '' }));
  }, [storages, content, setForm]);

  return <>
    <Field label="System">
      <Select value={form.preset} onChange={(event) => { const preset = presets[event.target.value]; set({ preset: event.target.value, ...(preset && { name: preset.name, url: preset.url }) }); }}>
        <option value="">Another one, by its address</option>
        {presets.map((preset, i) => <option key={preset.label} value={i}>{preset.label}</option>)}
      </Select>
    </Field>
    <Field label="Name"><Input required {...text('name')} placeholder={nameExample} /></Field>
    <Field label={`Address of the ${kind}`}><Input mono type="url" required {...text('url')} placeholder={urlExample} /></Field>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Node"><Select required {...text('node')}><option value="">Choose a node</option><NodeOptions nodes={nodes} /></Select></Field>
      <Field label="Storage for the file"><Select required disabled={!form.node} {...text('storage')}><option value="">{form.node && !storages ? 'Loading…' : 'Choose a storage'}</option><StorageOptions storages={usable} /></Select></Field>
    </div>
    {form.node && storages && !usable.length && (
      <Callout tone="warning" title={`No storage on this node takes ${kind}s`}>In Proxmox, open Datacenter, Storage, choose a storage of the type Directory such as “local”, and add “{contentName}” to its content.</Callout>
    )}
    {children}
    <Field label="SHA-256 checksum" optional hint="Recommended. Proxmox compares the download with it."><Input mono {...text('checksum')} /></Field>
  </>;
}
