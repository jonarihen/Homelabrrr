import Modal from '../../../components/Modal.jsx';
import Status from '../../../components/Status.jsx';
import When from '../../../components/When.jsx';
import { Rows } from '../../../components/sections.jsx';
import { CallList } from './DryRun.jsx';

const STATES = {
  success: ['ok', 'Done'], failed: ['danger', 'Failed'],
  ok: ['ok', 'Done'], skipped: ['off', 'There already'], condition_skipped: ['off', 'Left out'],
  error: ['danger', 'Failed'], error_ignored: ['warning', 'Failed, went on'], rolled_back: ['warning', 'Undone'],
};
export function RunStatus({ status }) {
  const [tone, say] = STATES[status] || ['off', status];
  return <Status tone={tone}>{say}</Status>;
}

/** What a run did on the firewall, step by step. */
export default function RunLog({ run, onClose }) {
  return (
    <Modal title={`Run for ${run.subject_label || run.subject_type}`} onClose={onClose} size="xl">
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-gray-400">
          <RunStatus status={run.status} /><When at={run.created_at} exact />
        </div>
        <Rows>
          {(run.log || []).map((entry, i) => (
            <div key={i} className="px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <p className="text-sm text-gray-100">{entry.label || entry.action}</p>
                <RunStatus status={entry.status} />
              </div>
              {entry.summary && <p className="mt-0.5 break-words text-xs text-gray-400">{entry.summary}</p>}
              {entry.error && <p className="mt-0.5 break-words text-xs text-red-400">{entry.error}</p>}
              {entry.artifacts?.length > 0 && <p className="mt-0.5 break-words text-xs text-gray-400">Made <span className="font-mono">{entry.artifacts.join(', ')}</span></p>}
              <CallList calls={entry.calls} />
              {entry.reverted?.map((rv, j) => (
                <p key={j} className={`mt-0.5 break-words text-xs ${rv.ok ? 'text-gray-400' : 'text-red-400'}`}>
                  {rv.ok ? 'Removed again: ' : 'Could not be removed again: '}<span className="font-mono">{rv.artifact}</span>{!rv.ok && `, ${rv.error}`}
                </p>
              ))}
            </div>
          ))}
        </Rows>
        {run.artifacts?.length > 0 && (
          <div>
            <h3 className="text-sm font-medium text-gray-100">What it left on the firewall</h3>
            <p className="mt-0.5 text-xs text-gray-400">The portal keeps this list, and removes exactly these things later.</p>
            <pre className="mt-2 overflow-x-auto border border-gray-800 bg-gray-950 p-3 font-mono text-xs text-gray-400">{JSON.stringify(run.artifacts, null, 2)}</pre>
          </div>
        )}
      </div>
    </Modal>
  );
}
