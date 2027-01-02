import api from '../../api.js';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { limitsText } from '../../utils/memberForm.js';
import { Empty } from '../Callout.jsx';
import { Button, Section } from '../sections.jsx';
import Status from '../Status.jsx';
import Table from '../Table.jsx';
import When from '../When.jsx';

const STATES = { open: ['ok', 'Open'], used: ['off', 'Used'], expired: ['off', 'Expired'], revoked: ['off', 'Revoked'], invalid: ['danger', 'Broken'] };
const names = (list) => list.map((entry) => entry.name).join(', ');

/** What the account behind a link is given, or was. */
function gives(preset, requires2fa) {
  if (!preset) return null;
  const own = preset.grantedPermissions?.length || 0;
  const limits = limitsText(null, preset.quotas);
  const parts = [
    preset.isAdmin ? 'Administrator' : preset.role ? `Role ${preset.role.name}` : own > 0 ? `${own} ${own === 1 ? 'permission' : 'permissions'}` : '',
    preset.vlans?.length > 0 && `${preset.vlans.length === 1 ? 'network' : 'networks'} ${names(preset.vlans)}`,
    preset.vms?.length > 0 && `${preset.vms.length === 1 ? 'VM' : 'VMs'} ${names(preset.vms)}`,
    limits && `at most ${limits}`,
    requires2fa && 'two-factor sign-in required',
    preset.notGiven?.length > 0 && `not handed over, no longer free: ${names(preset.notGiven)}`,
  ].filter(Boolean);
  const text = (preset.isAdmin || preset.role || own || parts.length === 0 ? parts : ['Basic account', ...parts]).join('; ') || 'Basic account';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The links made with “Send a link”. The link itself is shown once, when it is made. */
export default function Invites({ invites, onChanged }) {
  const confirm = useConfirm();
  const toast = useToast();
  const revoke = async (invite) => {
    const whose = invite.preset?.username ? ` for ${invite.preset.username}` : '';
    if (!await confirm({ title: `Revoke the link${whose}?`, message: 'It stops working at once and cannot be brought back. You can make a new one.', confirmLabel: 'Revoke', danger: true })) return;
    try {
      await api.delete(`/admin/invites/${invite.id}`);
      toast.success(`The link${whose} no longer works.`);
      onChanged();
    } catch (err) { toast.error(err.response?.data?.error || 'The link could not be revoked.'); }
  };
  return (
    <Section title="Invite links" about="With a link somebody makes their own account and password.">
      <Table
        label="Invite links" rows={invites}
        empty={<Empty title="No links yet">Add a member and choose “Send a link”, so that nobody has to pass on a password.</Empty>}
        columns={[
          { key: 'for', title: 'For', render: (invite) => invite.preset?.username || invite.usedBy || 'Anyone with the link' },
          { key: 'status', title: 'State', render: (invite) => { const [tone, label] = STATES[invite.status] || ['off', invite.status]; return <Status tone={tone}>{label}</Status>; } },
          { key: 'gives', title: 'Gives', render: (invite) => gives(invite.preset, invite.requires2fa) },
          { key: 'by', title: 'Made by', render: (invite) => invite.createdBy },
          { key: 'expires', title: 'Works until', render: (invite) => (invite.status === 'open' || invite.status === 'expired') && <When at={invite.expiresAt} never="It is used" /> },
          { key: 'used', title: 'Used by', render: (invite) => invite.usedBy && <>{invite.usedBy}, <When at={invite.usedAt} /></> },
        ]}
        actions={(invite) => invite.status === 'open' && <Button size="small" kind="danger" onClick={() => revoke(invite)}>Revoke</Button>}
      />
    </Section>
  );
}
