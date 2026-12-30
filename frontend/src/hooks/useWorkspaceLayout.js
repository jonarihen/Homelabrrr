import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api.js';
import useUnsavedChangesGuard from './useUnsavedChangesGuard.js';

// Send changes immediately, in order. While one save is in flight, only the
// newest layout needs sending next. Saving a preset takes an exact snapshot.
export default function useWorkspaceLayout(project, onSaved) {
  const [layout, setLayout] = useState(project.layout);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState(null);
  const latest = useRef(layout);
  const version = useRef(project.revision);
  const writing = useRef(false);
  const pending = useRef(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useUnsavedChangesGuard(saving || !!failure, 'The layout has not finished saving. Leave and lose unsaved changes?');

  const flush = useCallback(async () => {
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    setFailure(null);
    try {
      while (pending.current && mounted.current) {
        const job = pending.current;
        const { data } = await api.put('/ssh/workspaces/' + project.id,
          { ...job, revision: version.current }, { adapter: 'fetch', fetchOptions: { keepalive: true } });
        version.current = data.revision;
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
  }, [project.id, onSaved]);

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
