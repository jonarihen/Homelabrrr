import { localTime, modeLabel as shortMode } from './energyView.js';

// Pure helpers for the Hardware → Power policy panel. Kept out of the JSX so
// the request shape and status wording are unit-tested.

// With the names the iLO uses, for choosing one. Everywhere else the short word is enough.
export const POWER_MODES = [['low', 'Low (Static Low Power)'], ['dynamic', 'Dynamic (Balanced)'], ['high', 'High (Static High Performance)']];

export const modeLabel = (mode) => (mode ? shortMode(mode) : 'No automatic change');

// Only allowlisted fields go to the server, and an unset price-only default
// is omitted rather than silently defaulted. Thresholds stay as typed
// (Danish commas allowed); the server normalizes and validates them.
export function policyRequest(draft) {
  const price = draft.pricePolicy;
  const request = {
    version: draft.version,
    automationEnabled: draft.automationEnabled === true,
    schedule: {
      enabled: draft.schedule.enabled === true,
      timezone: draft.schedule.timezone,
      defaultMode: draft.schedule.defaultMode,
      windows: draft.schedule.windows.map(({ days, start, end, mode }) => ({ days, start, end, mode })),
    },
    pricePolicy: {
      enabled: price.enabled === true,
      basis: price.basis,
      contractRef: price.contractRef,
      area: price.area,
      minAutomaticUpshiftMinutes: price.minAutomaticUpshiftMinutes,
      expensive: { enabled: price.expensive.enabled === true, threshold: price.expensive.threshold,
        hysteresis: price.expensive.hysteresis, capMode: price.expensive.capMode },
      cheap: { enabled: price.cheap.enabled === true, threshold: price.cheap.threshold, hysteresis: price.cheap.hysteresis },
    },
  };
  if (price.priceOnlyDefault) request.pricePolicy.priceOnlyDefault = price.priceOnlyDefault;
  return request;
}

const OUTCOME_TEXT = {
  verified: 'Verified', already_set: 'Was already in that mode', unknown: 'Unverified, read again before the next try',
  failed: 'Failed', stale: 'Cancelled, the policy changed first', unavailable: 'The host is not running',
  read_failed: 'The iLO could not be read', host_not_running: 'The host is off or starting', policy_invalid: 'The saved policy is not valid',
  not_applied: 'Not applied', reachable: 'Reachable', drift_resumed: 'Resumed after a change on the iLO',
  drift_hold_released: 'Resumed with the weekly schedule', requested: 'Sent, waiting for the answer',
};

export function outcomeLabel(outcome) {
  if (!outcome) return 'None yet';
  if (outcome.startsWith('external_drift:')) return `Changed on the iLO to ${modeLabel(outcome.slice(15))}`;
  return OUTCOME_TEXT[outcome] || outcome.replaceAll('_', ' ');
}

// Status lines for operator visibility: hold, backoff, pending verification
// and in-flight state are distinct and never merged into one "error".
export function controlStatusLines(policy, nowMs = Date.now()) {
  const lines = [];
  if (!policy) return lines;
  if (policy.driftHold) {
    lines.push({ tone: 'warning', text: policy.driftHoldUntil
      ? `The mode was changed on the iLO itself. Automation waits until the next change of the weekly schedule (${localTime(policy.driftHoldUntil)}), or until you resume it.`
      : 'The mode was changed on the iLO itself. Automation waits until you resume it.' });
  }
  if (policy.pendingTarget) lines.push({ tone: 'warning', text: `The change to ${modeLabel(policy.pendingTarget)} is unverified. The next check reads the mode before anything is tried again.` });
  if (policy.nextAttemptAt && Date.parse(policy.nextAttemptAt) > nowMs) {
    lines.push({ tone: 'warning', text: `${policy.failureCount || 0} problem${policy.failureCount === 1 ? '' : 's'} in a row. The next automatic try is after ${localTime(policy.nextAttemptAt)}.` });
  }
  if (policy.lastError) lines.push({ tone: 'error', text: `Last problem: ${String(policy.lastError).replaceAll('_', ' ')}.` });
  if (policy.actionInFlight) lines.push({ tone: 'info', text: 'The server is changing its mode right now. Save again when it is done.' });
  return lines;
}
