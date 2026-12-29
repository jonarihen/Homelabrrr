import { describeDays, sleepLabel } from '../../utils/schedule.js';
import { Button, Row, Rows, Section } from './sections.jsx';

export default function PowerTab({ running, pending, busy, onAction, schedule, onEditSchedule }) {
  const label = (action, text, active) => (pending === action ? active : text);
  return (
    <div className="space-y-8">
      <Section title="Power" about="These go through the host, so they work even when you cannot sign in to the VM.">
        <Rows>
          {running ? <>
            <Row title="Reboot" about="Asks the operating system to shut down, then starts the VM again. Also applies hardware changes that are waiting.">
              <Button onClick={() => onAction('reboot')} disabled={busy}>{label('reboot', 'Reboot', 'Rebooting…')}</Button>
            </Row>
            <Row title="Shut down" about="Asks the operating system to shut down cleanly.">
              <Button onClick={() => onAction('shutdown')} disabled={busy}>{label('shutdown', 'Shut down', 'Shutting down…')}</Button>
            </Row>
            <Row title="Stop" about="Cuts the power at once. Unsaved data in the VM is lost.">
              <Button kind="danger" onClick={() => onAction('stop')} disabled={busy}>{label('stop', 'Stop', 'Stopping…')}</Button>
            </Row>
          </> : (
            <Row title="Start" about="The VM is off.">
              <Button kind="primary" onClick={() => onAction('start')} disabled={busy}>{label('start', 'Start', 'Starting…')}</Button>
            </Row>
          )}
        </Rows>
      </Section>

      <Section title="Automatic">
        <Rows>
          <Row title="Off hours" about={schedule?.enabled
            ? `${sleepLabel(schedule).replace(/^s/, 'S')}, ${describeDays(schedule.days).toLowerCase()} (${schedule.timezone})${schedule.skipActive ? '. The next shutdown is skipped.' : ''}`
            : 'Shut the VM down and start it again at set times, for example overnight.'}
          >
            <Button onClick={onEditSchedule}>{schedule ? 'Change' : 'Set up'}</Button>
          </Row>
        </Rows>
      </Section>
    </div>
  );
}
