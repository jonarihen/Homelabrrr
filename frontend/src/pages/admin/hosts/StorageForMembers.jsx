import { useEffect, useState } from 'react';
import api from '../../../api.js';
import { Switch } from '../../../components/Field.jsx';
import { Button, Row } from '../../../components/sections.jsx';
import { useToast } from '../../../contexts/FeedbackContext.jsx';

// What Proxmox calls the content of a storage.
const HOLDS = { images: 'disks', rootdir: 'containers', iso: 'ISO images', import: 'cloud images', vztmpl: 'container templates', backup: 'backups', snippets: 'snippets' };
const holds = (content) => String(content || '').split(',').filter(Boolean).map((word) => HOLDS[word] || word).join(', ');
const names = (pools) => pools.map((pool) => pool.storage).join(', ');

/**
 * Which storage of a host members may choose for a VM. A hidden one is not in their
 * lists, and the server refuses it. Everything is open until somebody hides it.
 * Goes inside <Rows>.
 */
export default function StorageForMembers({ hostId, hostName }) {
  const toast = useToast();
  const [pools, setPools] = useState(null);
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState({}); // storage → saving

  useEffect(() => {
    let current = true;
    api.get(`/admin/pve-hosts/${hostId}/storages`)
      .then(({ data }) => { if (current) setPools(data); })
      .catch((err) => { if (current) setFailed(err.response?.data?.error || 'The storage of this host could not be read.'); });
    return () => { current = false; };
  }, [hostId]);

  const mark = (storage, exposed) => setPools((old) => old.map((pool) => (pool.storage === storage ? { ...pool, exposed } : pool)));
  const change = async (pool, exposed) => {
    setBusy((old) => ({ ...old, [pool.storage]: true }));
    mark(pool.storage, exposed); // at once, and back if the server refuses
    try { await api.put(`/admin/pve-hosts/${hostId}/storages/${encodeURIComponent(pool.storage)}`, { exposed }); }
    catch (err) {
      mark(pool.storage, pool.exposed);
      toast.error(err.response?.data?.error || `Could not change ${pool.storage}. Try again.`);
    } finally { setBusy((old) => ({ ...old, [pool.storage]: false })); }
  };

  const shown = (pools || []).filter((pool) => pool.exposed);
  const hidden = (pools || []).filter((pool) => !pool.exposed);
  const about = failed || (!pools ? 'Loading…' : !pools.length ? 'This host has no storage.'
    : `${shown.length ? `They can choose ${names(shown)}.` : 'They can choose none, so they cannot make VMs here.'}${hidden.length ? ` Hidden: ${names(hidden)}.` : ''}`);

  return (
    <>
      <Row title="Storage for members" about={about}>
        {pools?.length > 0 && <Button size="small" aria-expanded={open} aria-label={`${open ? 'Close' : 'Change'} storage for members on ${hostName}`} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Change'}</Button>}
      </Row>
      {open && pools.map((pool) => (
        <Row key={pool.storage} title={<span className="font-mono">{pool.storage}</span>} about={[pool.type, holds(pool.content)].filter(Boolean).join(' for ')}>
          <Switch label={pool.exposed ? 'Shown' : 'Hidden'} aria-label={`Members can choose ${pool.storage}`} checked={!!pool.exposed} disabled={!!busy[pool.storage]} onChange={(event) => change(pool, event.target.checked)} />
        </Row>
      ))}
    </>
  );
}
