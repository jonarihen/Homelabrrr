import { dateTime } from '../utils/dates.js';
import { leaseText, leaseTone } from '../utils/lease.js';
import { Tag } from './Status.jsx';

const TONES = { ok: undefined, muted: undefined, warn: 'warning', expired: 'danger' };

// Countdown badge for a VM lease ("Expires in 12 days"). Renders nothing when
// the VM has no lease.
export default function LeaseBadge({ lease, className = '' }) {
  if (!lease || !lease.hasLease) return null;
  const text = leaseText(lease);
  if (!text) return null;

  return <Tag tone={TONES[leaseTone(lease)]} title={lease.expiresAt ? `The lease ends ${dateTime(lease.expiresAt)}` : 'This VM has no expiry'} className={className}>{text}</Tag>;
}
