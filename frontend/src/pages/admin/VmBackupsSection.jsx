import { useEffect, useState } from 'react';
import api from '../../api.js';
import { Row, Rows, Section } from '../../components/sections.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';

// Who looks after the backups of the VMs: the portal, or Proxmox by itself.
export default function VmBackupsSection() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [state, setState] = useState(null); // { enabled, schedules }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isAdmin = !!user?.isAdmin;
  useEffect(() => {
    let current = true;
    if (isAdmin) api.get('/admin/vm-backups').then(({ data }) => { if (current) setState(data); }).catch(() => {});
    return () => { current = false; };
  }, [isAdmin]);
  if (typeof state?.enabled !== 'boolean') return null;

  const change = async (enabled) => {
    if (!await confirm(enabled ? {
      title: 'Let the portal make backups',
      message: 'Members can then set up backups for their VMs. On a Proxmox Backup Server they count towards the same retention as the backups of your own jobs. Leave this off if Proxmox already backs up your VMs.',
      confirmLabel: 'Turn on',
    } : {
      title: 'Turn automatic backups off',
      message: `${state.schedules ? `${state.schedules === 1 ? 'The one schedule' : `The ${state.schedules} schedules`} that members have set up will not run any more. ` : ''}Backups that were already made stay.`,
      confirmLabel: 'Turn off',
    })) return;
    setSaving(true);
    setError('');
    try { await api.put('/admin/vm-backups', { enabled }); setState({ ...state, enabled }); }
    catch (err) { setError(err.response?.data?.error || 'Could not change this. Try again.'); }
    finally { setSaving(false); }
  };

  return (
    <Section title="Backups of VMs">
      <Rows>
        <Row title="The portal makes backups at set times" about={<>
          {state.enabled
            ? 'Members choose the times on the Backups tab of their VM, and are reminded when a VM has had no backup for 14 days.'
            : 'Off: the portal starts no backups by itself, does not look for missing ones and reminds nobody. Right if Proxmox or a Proxmox Backup Server takes care of it.'}
          {error && <span role="alert" className="mt-1 block text-red-300">{error}</span>}
        </>}>
          <label className="flex items-center gap-2 text-xs text-gray-200 pointer-coarse:min-h-10">
            <input type="checkbox" role="switch" aria-label="The portal makes backups at set times" checked={state.enabled} disabled={saving} onChange={(e) => change(e.target.checked)} className="h-4 w-4 accent-orange-600" />
            {state.enabled ? 'On' : 'Off'}
          </label>
        </Row>
      </Rows>
    </Section>
  );
}
