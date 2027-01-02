// Personal settings for the browser SSH console (user_preferences.console).
//
// Only what differs from the defaults matters to the client, so stored values
// are cleaned on the way in AND out: an old row with a removed option, or a
// client sending junk, both fall back to the default for that setting alone.
// The frontend keeps the same list in utils/consoleSettings.js; its test
// compares the two.

type Rule =
  | { kind: 'choice'; options: readonly string[]; fallback: string }
  | { kind: 'number'; min: number; max: number; step: number; fallback: number }
  | { kind: 'flag'; fallback: boolean }
  | { kind: 'username'; fallback: string }
  | { kind: 'keyId'; fallback: null };

export const CONSOLE_SETTING_RULES: Record<string, Rule> = {
  // Appearance
  theme: { kind: 'choice', options: ['homelabrrr', 'dracula', 'gruvbox', 'nord', 'solarized-dark', 'tokyo-night', 'light'], fallback: 'homelabrrr' },
  fontFamily: { kind: 'choice', options: ['plex', 'jetbrains', 'fira', 'cascadia', 'source-code', 'system'], fallback: 'plex' },
  fontSize: { kind: 'number', min: 9, max: 28, step: 1, fallback: 14 },
  lineHeight: { kind: 'number', min: 1, max: 1.8, step: 0.05, fallback: 1.15 },
  cursorStyle: { kind: 'choice', options: ['block', 'bar', 'underline'], fallback: 'block' },
  cursorBlink: { kind: 'flag', fallback: true },
  // Mouse and scrolling
  scrollback: { kind: 'number', min: 500, max: 50000, step: 500, fallback: 5000 },
  scrollSpeed: { kind: 'number', min: 1, max: 10, step: 1, fallback: 3 },
  wheelInApps: { kind: 'choice', options: ['lines', 'pages', 'off'], fallback: 'lines' },
  linkClick: { kind: 'choice', options: ['click', 'ctrl'], fallback: 'click' },
  // Copy and paste
  copyOnSelect: { kind: 'flag', fallback: false },
  rightClick: { kind: 'choice', options: ['menu', 'paste'], fallback: 'menu' },
  shortcutCopyPaste: { kind: 'flag', fallback: true },
  remoteClipboard: { kind: 'flag', fallback: true },
  bell: { kind: 'choice', options: ['off', 'flash'], fallback: 'off' },
  // Signing in
  autoConnect: { kind: 'flag', fallback: true },
  defaultUsername: { kind: 'username', fallback: '' },
  defaultKeyId: { kind: 'keyId', fallback: null },
  tmuxMouse: { kind: 'flag', fallback: true },
  workspaceTmux: { kind: 'flag', fallback: false },
  // Keyboard and screen reader
  screenReader: { kind: 'flag', fallback: false },
};

// What a Unix account name may look like; it ends up as the SSH user name.
const USERNAME_RE = /^[A-Za-z_][A-Za-z0-9_.@-]{0,63}$/;

function clean(rule: Rule, value: unknown): unknown {
  switch (rule.kind) {
    case 'choice': return rule.options.includes(value as string) ? value : rule.fallback;
    case 'flag': return typeof value === 'boolean' ? value : rule.fallback;
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return rule.fallback;
      const stepped = Math.round(value / rule.step) * rule.step;
      return Number(Math.min(rule.max, Math.max(rule.min, stepped)).toFixed(2));
    }
    case 'username': return typeof value === 'string' && USERNAME_RE.test(value) ? value : rule.fallback;
    case 'keyId': return Number.isInteger(value) && (value as number) > 0 ? value : rule.fallback;
  }
}

export function normalizeConsoleSettings(input: unknown): Record<string, unknown> {
  const values = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(CONSOLE_SETTING_RULES).map(([key, rule]) => [key, clean(rule, values[key])]));
}
