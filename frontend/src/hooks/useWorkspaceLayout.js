import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api.js';
import { takeOver } from '../utils/workspaceLayout.js';

const MAX_CONFLICTS = 3; // in a row

// Send changes immediately, in order. While one save is in flight, only the
// newest layout needs sending next. Saving a preset takes an exact snapshot.
// When another browser tab saved in between, this one goes on with its own layout
// and the servers that were added there: reloading would end its shells.
export default function useWorkspaceLayout(project, onSaved) {
  const [layout, setLayout] = useState(project.layout);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState(null);
  const latest = useRef(layout);
  const version = useRef(project.revision);
  const agreed = useRef(project.layout); // as last saved or read
  const writing = useRef(false);
  const pending = useRef(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // True when the changes still waiting can be saved after all.
  const catchUp = useCallback(async () => {
    const { data } = await api.get('/ssh/workspaces');
    const theirs = data.find(({ id }) => id === project.id);
    if (!theirs || !mounted.current) return false;
    const mine = latest.current;
    const job = pending.current;
    const merge = (value) => takeOver(value, agreed.current, theirs.layout);
    latest.current = merge(mine);
    pending.current = { ...job, layout: job.layout === mine ? latest.current : merge(job.layout) };
    agreed.current = theirs.layout;
    version.current = theirs.revision;
    setLayout(latest.current);
    return true;
  }, [project.id]);

  const flush = useCallback(async () => {
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    setFailure(null);
    try {
      for (let conflicts = 0; pending.current && mounted.current;) {
        const job = pending.current;
        let data;
        try {
          ({ data } = await api.put('/ssh/workspaces/' + project.id,
            { ...job, revision: version.current }, { adapter: 'fetch', fetchOptions: { keepalive: true } }));
        } catch (error) {
          conflicts += 1;
          if (error.response?.status !== 409 || conflicts > MAX_CONFLICTS || !await catchUp()) throw error;
          continue;
        }
        conflicts = 0;
        version.current = data.revision;
        agreed.current = data.layout;
        if (!mounted.current) return;
        onSaved(data);
        if (pending.current === job) pending.current = null;
        if (job.savePreset && latest.current !== job.layout) pending.current = { layout: latest.current };
      }
    } catch (error) {
      setFailure({ message: error.response?.data?.error || 'Layout not saved', conflict: error.response?.status === 409 });
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }, [project.id, onSaved, catchUp]);

  const update = useCallback((change) => {
    const next = change(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    setLayout(next);
    if (!pending.current?.savePreset) pending.current = { layout: next };
    flush();
  }, [flush]);

  const savePreset = () => {
    pending.current = { layout: latest.current, savePreset: true };
    flush();
  };
  return { layout, update, saving, failure, retry: flush, savePreset };
}
