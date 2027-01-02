import { Button, Row, Rows, Section } from '../../../components/sections.jsx';
import Status from '../../../components/Status.jsx';
import { toDate } from '../../../utils/dates.js';

const HOUR = 60 * 60 * 1000;
// What runs, what ended in the last hour, and what still waits for somebody: a
// configuration left on the old host is not history.
const worthShowing = (migration) => migration.status === 'running' || (migration.status === 'ok' && !!migration.kept_source)
  || (migration.finished_at && Date.now() - toDate(migration.finished_at) < HOUR);

const stateOf = ({ status, progress }) => (status === 'running' ? ['busy', typeof progress === 'number' ? `Migrating, ${Math.round(progress)}%` : 'Migrating']
  : status === 'ok' ? ['ok', 'Done'] : ['danger', 'Failed']);

/** VMs on their way to another host. They go on after the dialog that started them is closed. */
export default function Migrations({ migrations, onCleanup }) {
  const shown = migrations.filter(worthShowing);
  if (!shown.length) return null;
  return (
    <Section title="Migrations">
      <Rows>
        {shown.map((migration) => {
          const [tone, label] = stateOf(migration);
          const left = migration.status === 'ok' && !!migration.kept_source;
          return (
            <Row
              key={migration.id} title={migration.name || `VM ${migration.vmid}`}
              about={<>
                From {migration.sourceHostName || migration.sourceNodeName} to {migration.targetHostName || migration.targetNodeName}
                {left && <span className="mt-0.5 block">Its old configuration is still on {migration.sourceHostName || migration.sourceNodeName}.</span>}
                {(left || migration.status === 'error') && migration.status_detail && <span className={`mt-0.5 block ${left ? '' : 'text-red-400'}`}>{migration.status_detail}</span>}
              </>}
            >
              <Status tone={tone}>{label}</Status>
              {left && <Button size="small" onClick={() => onCleanup(migration)}>Remove old configuration</Button>}
            </Row>
          );
        })}
      </Rows>
    </Section>
  );
}
