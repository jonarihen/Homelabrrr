import { useEffect, useState } from 'react';
import api from '../../api.js';
import { Row, Rows } from '../../components/sections.jsx';

// Whether the portal mentions a missing backup of this VM.
export default function BackupCare({ node, vmid }) {
  const base = `/vms/${node}/${vmid}`;
  const [state, setState] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api.get(`${base}/attention`).then((r) => { if (current) setState({ enabled: r.data?.backupReminder !== false, canChange: !!r.data?.canChange }); }).catch(() => {});
    return () => { current = false; };
  }, [base]);
  if (!state) return null;
  const change = async (enabled) => {
    setSaving(true);
    setError('');
    try {
      await api.put(`${base}/backup-reminder`, { enabled });
      setState({ ...state, enabled });
    } catch (err) { setError(err.response?.data?.error || 'Could not change this'); }
    finally { setSaving(false); }
  };
  return <Rows>
    <Row title="Remind me of missing backups" about={<>
      Shown on your overview when there is no backup from the last 14 days. Switch it off for a VM that needs none.
      {error && <span role="alert" className="mt-1 block text-red-300">{error}</span>}
    </>}>
      <label className="flex items-center gap-2 text-xs text-gray-200 pointer-coarse:min-h-10">
        <input type="checkbox" role="switch" aria-label="Remind me of missing backups" checked={state.enabled} disabled={saving || !state.canChange} onChange={(e) => change(e.target.checked)} className="h-4 w-4 accent-orange-600" />
        {state.enabled ? 'On' : 'Off'}
      </label>
    </Row>
  </Rows>;
}
