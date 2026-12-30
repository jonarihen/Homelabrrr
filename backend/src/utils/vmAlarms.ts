// VM alarms, the part without a database or a network: what a user may set, and
// when an alarm goes off or is over. The loop that feeds it is src/alarmMonitor.ts.

export const ALARM_KINDS = ['disk', 'memory', 'cpu', 'stopped', 'started', 'rebooted'] as const;
export type AlarmKind = (typeof ALARM_KINDS)[number];
export const isLevel = (kind: string) => kind === 'disk' || kind === 'memory' || kind === 'cpu';

export interface AlarmSettings { kind: AlarmKind; threshold: number | null; minutes: number | null; mountpoint: string; byMail: boolean; byDiscord: boolean }

/** Cleans what a user sent, or says what is wrong with it. */
export function parseAlarm(input: any): AlarmSettings | { error: string } {
  const kind = input?.kind;
  if (!ALARM_KINDS.includes(kind)) return { error: 'Choose what the alarm is about' };
  const byMail = input.byMail === true;
  const byDiscord = input.byDiscord === true;
  if (!byMail && !byDiscord) return { error: 'Choose mail, Discord or both' };
  const rest = { kind, byMail, byDiscord };
  if (!isLevel(kind)) return { ...rest, threshold: null, minutes: null, mountpoint: '' };
  const { threshold, minutes = 10, mountpoint = '' } = input;
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 99) return { error: 'The limit must be between 1 and 99 percent' };
  if (kind === 'disk') {
    if (typeof mountpoint !== 'string' || mountpoint.length > 200 || /[\p{Cc}]/u.test(mountpoint)) return { error: 'The disk is not valid' };
    return { ...rest, threshold, minutes: null, mountpoint };
  }
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) return { error: 'The time must be between 1 and 120 minutes' };
  return { ...rest, threshold, minutes, mountpoint: '' };
}

// ─── Levels: disk, memory, processor ─────────────────────────────────────────

export interface Level { percent: number; where?: string }
export interface LevelState { firing?: boolean; aboveSince?: number; lastSent?: number; told?: boolean; percent?: number }
export type Outcome<S> = { state: S; event: 'fired' | 'cleared' | null };

// An alarm that is over has to drop a little below its limit first, and after a
// message it stays quiet for a while: a value that hovers around the limit
// would otherwise send one after the other.
const CLEAR_BELOW = 3;
const QUIET_MS = 30 * 60_000;

export function stepLevel(alarm: Pick<AlarmSettings, 'threshold' | 'minutes'>, state: LevelState, level: Level, now: number): Outcome<LevelState> {
  const percent = Math.round(level.percent * 10) / 10;
  const limit = alarm.threshold!;
  const mayTell = state.lastSent === undefined || now - state.lastSent >= QUIET_MS;
  if (state.firing) {
    // It came back during the quiet time and is still there: now it is news.
    if (!state.told && mayTell && percent >= limit) return { state: { ...state, percent, told: true, lastSent: now }, event: 'fired' };
    // For very low limits half of it, or it would have to fall below zero.
    if (percent > Math.max(limit - CLEAR_BELOW, limit / 2)) return { state: { ...state, percent }, event: null };
    // Only say it is over to somebody who heard that it began.
    return { state: { percent, lastSent: state.lastSent }, event: state.told ? 'cleared' : null };
  }
  if (percent < limit) return { state: { percent, lastSent: state.lastSent }, event: null };
  const aboveSince = state.aboveSince ?? now;
  if (now - aboveSince < (alarm.minutes ?? 0) * 60_000) return { state: { ...state, percent, aboveSince }, event: null };
  return { state: { firing: true, aboveSince, percent, told: mayTell, lastSent: mayTell ? now : state.lastSent }, event: mayTell ? 'fired' : null };
}

/** The fullest of the filesystems an alarm watches, or null when there is none. */
export function diskLevel(filesystems: { mountpoint: string; usedBytes: number | null; totalBytes: number | null }[], mountpoint: string): Level | null {
  let worst: Level | null = null;
  for (const fs of filesystems) {
    if ((mountpoint && fs.mountpoint !== mountpoint) || !fs.totalBytes || fs.usedBytes === null) continue;
    const percent = Math.min(100, fs.usedBytes / fs.totalBytes * 100);
    if (!worst || percent > worst.percent) worst = { percent, where: fs.mountpoint };
  }
  return worst;
}

// ─── Power: stopped, started, rebooted ───────────────────────────────────────

export interface PowerState { status?: 'running' | 'stopped'; uptime?: number; at?: number; downSeen?: number }
export type PowerEvent = 'stopped' | 'started' | 'rebooted';

// The host refreshes its numbers every few seconds, so an uptime can lag.
const LAG_SECONDS = 45;

// The host counts a VM's uptime from its last start. It was restarted between two
// looks when the uptime went back, or when it is shorter than the time between
// them although it should have grown by that much.
function wasRestarted(state: PowerState, uptime: number, now: number) {
  const before = state.uptime ?? 0;
  const elapsed = (now - (state.at ?? now)) / 1000;
  return uptime < before || (uptime < elapsed && before + elapsed - uptime > LAG_SECONDS);
}

/**
 * Compares two looks at a VM. "Stopped" waits for a second look: during a reboot
 * the VM is off for a moment too.
 */
export function stepPower(state: PowerState, seen: { status: string; uptime?: number }, now: number): { state: PowerState; event: PowerEvent | null } {
  if (seen.status !== 'running' && seen.status !== 'stopped') return { state, event: null }; // paused, unknown
  const uptime = seen.uptime ?? 0;
  if (seen.status === 'stopped') {
    if (state.status !== 'running') return { state: { status: 'stopped', at: now }, event: null };
    const looks = (state.downSeen ?? 0) + 1;
    return looks < 2 ? { state: { ...state, downSeen: looks }, event: null } : { state: { status: 'stopped', at: now }, event: 'stopped' };
  }
  const next: PowerState = { status: 'running', uptime, at: now };
  if (state.status === undefined) return { state: next, event: null }; // first look
  if (state.status === 'stopped') return { state: next, event: 'started' };
  // Exactly the same uptime is the same old number; wait for a fresh one.
  if (uptime === state.uptime) return { state: { status: 'running', uptime, at: state.at }, event: null };
  return { state: next, event: wasRestarted(state, uptime, now) ? 'rebooted' : null };
}

// ─── Words ───────────────────────────────────────────────────────────────────

const WHAT: Record<string, string> = { memory: 'Memory', cpu: 'Processor' };
const POWER: Record<PowerEvent, string> = { stopped: 'was stopped', started: 'was started', rebooted: 'was rebooted' };

export function levelMessage(vm: string, alarm: Pick<AlarmSettings, 'kind' | 'threshold' | 'minutes'>, level: Level, event: 'fired' | 'cleared') {
  const what = alarm.kind === 'disk' ? `Disk ${level.where ?? ''}`.trim() : WHAT[alarm.kind];
  const percent = `${Math.round(level.percent)}%`;
  return event === 'fired'
    ? { title: `${vm}: ${what} is at ${percent}`, body: `The limit you set is ${alarm.threshold}%${alarm.minutes ? ` for ${alarm.minutes} minutes` : ''}.` }
    : { title: `${vm}: ${what} is back to ${percent}`, body: `It is below the limit of ${alarm.threshold}% again.` };
}

export const powerMessage = (vm: string, event: PowerEvent) => ({ title: `${vm} ${POWER[event]}`, body: '' });
