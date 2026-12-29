// Finding and opening tmux sessions on a guest over an existing SSH connection.
// Nothing is installed there: these are the commands the user could type, run
// on their own channel so whatever they are doing in the shell is untouched.

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

// Non-login shells often lack the directories Homebrew and local builds use.
// 127 is the shell's own "command not found", so "no tmux" has one meaning.
const inShell = (script: string) => `sh -c ${quote(`PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:/home/linuxbrew/.linuxbrew/bin:$HOME/.local/bin"; export PATH; command -v tmux >/dev/null 2>&1 || exit 127; ${script}`)}`;

// The name goes last because it is the only field that may contain the separator.
const FORMAT = ['session_id', 'session_windows', 'session_attached', 'session_activity', 'mouse', 'pane_current_command', 'session_name']
  .map((field) => `#{${field}}`).join('|');

export const isTmuxSessionId = (value: unknown): value is string => typeof value === 'string' && /^\$\d{1,9}$/.test(value);
// tmux itself replaces ':' and '.'; the rest keeps names easy to type later.
export const isTmuxSessionName = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_-]{0,49}$/.test(value);

export const listCommand = () => inShell(`tmux list-sessions -F ${quote(FORMAT)}`);
export const createCommand = (name: string) => inShell(`tmux new-session -d -s ${quote(name)} -P -F ${quote('#{session_id}')}`);
export const killCommand = (id: string) => inShell(`tmux kill-session -t ${quote(id)}`);
// `mouse on` makes the wheel scroll tmux's history. Without it tmux hands the
// wheel to the shell as arrow keys, which browses the command history instead.
// Set for this session only, and never in the way of attaching.
export const attachCommand = (id: string, mouse: boolean) => inShell(
  `${mouse ? `tmux set-option -t ${quote(id)} mouse on >/dev/null 2>&1; ` : ''}exec tmux -u attach-session -t ${quote(id)}`,
);

export interface TmuxSession { id: string; name: string; windows: number; attached: number; activeAt: number; command: string; mouse: boolean }

export function parseSessions(output: string): TmuxSession[] {
  const sessions: TmuxSession[] = [];
  for (const line of output.split('\n')) {
    const [id, windows, attached, activity, mouse, command, ...name] = line.split('|');
    if (!isTmuxSessionId(id) || !name.length) continue;
    sessions.push({
      id,
      name: name.join('|').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 100),
      windows: Number(windows) || 0,
      attached: Number(attached) || 0,
      activeAt: (Number(activity) || 0) * 1000,
      command: command.slice(0, 60),
      mouse: mouse === '1',
    });
  }
  return sessions.slice(0, 100).sort((a, b) => b.activeAt - a.activeAt || a.name.localeCompare(b.name));
}
