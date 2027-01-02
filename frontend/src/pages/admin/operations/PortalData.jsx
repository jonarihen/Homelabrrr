import Status from '../../../components/Status.jsx';
import When from '../../../components/When.jsx';
import { Button, Row, Rows, Section } from '../../../components/sections.jsx';
import { backupVerificationLabel } from '../../../utils/backupVerification.js';

const UNITS = [['GB', 1024 ** 3], ['MB', 1024 ** 2], ['KB', 1024]];
function size(value) {
  const bytes = Number(value || 0);
  const [unit, length] = UNITS.find(([, each]) => bytes >= each) || ['B', 1];
  return `${unit === 'B' ? bytes : (bytes / length).toFixed(1)} ${unit}`;
}
const many = (count, one, more) => `${count} ${count === 1 ? one : more}`;

function backupState({ enabled, running, latest }) {
  if (!enabled) return ['warning', 'Not set up'];
  if (running || latest?.status === 'running') return ['busy', 'Running'];
  return latest?.status === 'error' ? ['danger', 'The last one failed'] : ['ok', 'On'];
}

/** What the portal itself keeps: its database, the backups of it, and the key of its secrets. */
export default function PortalData({ data, isAdmin, busy, onClean, onBackup, onRotate }) {
  const { database, backups, encryption, encryptionRotation: rotation } = data;
  const { latest } = backups;
  const [tone, label] = backupState(backups);
  const old = rotation?.total || 0;
  return (
    <Section title="The portal itself" about="Not the VMs: who belongs to what, settings, and stored secrets.">
      <Rows>
        <Row title="Backups of the database" about={backups.enabled ? <>
          Encrypted, copied to another machine, and restored into a temporary database each time, to prove that it works. That needs the right CREATEDB and some space.
          <span className="mt-1 block text-gray-100">
            {latest ? <>Last one <When at={latest.created_at} />: {size(latest.size_bytes)}, {backupVerificationLabel(latest).toLowerCase()}.</> : 'None was made yet.'}
            {' '}Last one restored completely: <When at={backups.lastFullRestoreVerifiedAt} never="never" />.
          </span>
          {latest?.detail && <span className="mt-1 block text-red-400">{latest.detail}</span>}
        </> : 'Without them a broken disk takes the portal with it. Set BACKUP_DIR, BACKUP_OFFSITE_DIR and BACKUP_ENCRYPTION_KEY on the server to turn them on.'}>
          <Status tone={tone}>{label}</Status>
          {isAdmin && backups.enabled && <Button size="small" disabled={!!busy} busy={busy === 'backup'} onClick={onBackup}>Back up now</Button>}
        </Row>
        <Row title="Database" about={<>
          Keeps the audit log for {many(database.retentionDays.audit, 'day', 'days')} and finished jobs for {many(database.retentionDays.jobs, 'day', 'days')}. What is older is deleted every day.
          {database.lastRun?.finishedAt && <> Last done <When at={database.lastRun.finishedAt} />.</>}
        </>}>
          <span className="font-mono text-xs text-gray-100">{size(database.databaseBytes)}</span>
          {isAdmin && <Button size="small" disabled={!!busy} busy={busy === 'clean'} onClick={onClean}>Clean up now</Button>}
        </Row>
        <Row title="Key for stored secrets" about={<>
          {old ? `${many(old, 'secret is', 'secrets are')} still encrypted with an older key.` : 'Every secret is encrypted with this key.'}
          {encryption.legacyKeyCount > 0 && ` ${many(encryption.legacyKeyCount, 'older key is', 'older keys are')} still accepted.`}
          {rotation?.undecryptable > 0 && <span className="mt-1 block text-red-400">{many(rotation.undecryptable, 'secret cannot be read, because its key is', 'secrets cannot be read, because their key is')} missing on the server. Add it to SECRET_ENCRYPTION_PREVIOUS_KEYS before you change the others over.</span>}
        </>}>
          <span className="font-mono text-xs text-gray-100">{encryption.currentKeyId}</span>
          {data.capabilities?.rotateEncryption && old > 0 && <Button size="small" disabled={!!busy || rotation.undecryptable > 0} busy={busy === 'rotate'} onClick={onRotate}>Use the current key for all</Button>}
        </Row>
      </Rows>
    </Section>
  );
}
