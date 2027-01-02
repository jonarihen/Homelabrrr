// Personal SSH console settings: the same list the backend cleans and stores
// (backend/src/utils/consoleSettings.ts; the test compares the two), plus what
// only the browser needs, such as the colours behind a theme name.

export const CONSOLE_DEFAULTS = {
  theme: 'homelabrrr', fontFamily: 'plex', fontSize: 14, lineHeight: 1.15, cursorStyle: 'block', cursorBlink: true,
  scrollback: 5000, scrollSpeed: 3, wheelInApps: 'lines', linkClick: 'click',
  copyOnSelect: false, rightClick: 'menu', shortcutCopyPaste: true, remoteClipboard: true, bell: 'off',
  autoConnect: true, defaultUsername: '', defaultKeyId: null, tmuxMouse: true, workspaceTmux: false, screenReader: false,
};

export const FONT_SIZE = { min: 9, max: 28 };
// A phone keeps its own size, on the phone: what suits a monitor leaves room for
// some forty characters there.
export const TOUCH_FONT_SIZE = { min: 7, max: 28, fallback: 12 };

// Fonts other than IBM Plex Mono are used when they are installed on the
// viewer's computer; the fallback keeps the grid monospaced.
export const FONTS = {
  plex: { label: 'IBM Plex Mono', css: "'IBM Plex Mono'" },
  jetbrains: { label: 'JetBrains Mono', css: "'JetBrains Mono', 'JetBrainsMono Nerd Font'", local: true },
  fira: { label: 'Fira Code', css: "'Fira Code', 'FiraCode Nerd Font'", local: true },
  cascadia: { label: 'Cascadia Code', css: "'Cascadia Code', 'CaskaydiaCove Nerd Font'", local: true },
  'source-code': { label: 'Source Code Pro', css: "'Source Code Pro'", local: true },
  system: { label: 'System monospace', css: 'ui-monospace, SFMono-Regular' },
};
export const fontStack = (key) => `${(FONTS[key] || FONTS.plex).css}, Consolas, Menlo, 'DejaVu Sans Mono', monospace`;

const theme = (label, background, foreground, cursor, selection, normal, bright) => {
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
  return {
    label,
    colors: {
      background, foreground, cursor, cursorAccent: background, selectionBackground: selection,
      ...Object.fromEntries(names.map((name, i) => [name, normal[i]])),
      ...Object.fromEntries(names.map((name, i) => [`bright${name[0].toUpperCase()}${name.slice(1)}`, bright[i]])),
    },
  };
};
export const THEMES = {
  homelabrrr: theme('Homelabrrr', '#0b0d11', '#e9ecef', '#ff5a1f', '#3a3f47',
    ['#1a1e25', '#e5484d', '#3fd97f', '#ffb224', '#5b9dff', '#d183e8', '#39c5cf', '#c7ccd3'],
    ['#646c77', '#ff7b80', '#7ee8a8', '#ffcb66', '#8dbbff', '#e3a8f3', '#7adde4', '#ffffff']),
  dracula: theme('Dracula', '#282a36', '#f8f8f2', '#f8f8f2', '#44475a',
    ['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2'],
    ['#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff']),
  gruvbox: theme('Gruvbox Dark', '#282828', '#ebdbb2', '#ebdbb2', '#504945',
    ['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984'],
    ['#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2']),
  nord: theme('Nord', '#2e3440', '#d8dee9', '#d8dee9', '#434c5e',
    ['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0'],
    ['#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4']),
  'solarized-dark': theme('Solarized Dark', '#002b36', '#93a1a1', '#93a1a1', '#073642',
    ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5'],
    ['#586e75', '#cb4b16', '#859900', '#b58900', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3']),
  'tokyo-night': theme('Tokyo Night', '#1a1b26', '#c0caf5', '#c0caf5', '#33467c',
    ['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6'],
    ['#414868', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5']),
  light: theme('Light', '#fafafa', '#383a42', '#526eff', '#d0d7e5',
    ['#383a42', '#e45649', '#50a14f', '#c18401', '#4078f2', '#a626a4', '#0184bc', '#a0a1a7'],
    ['#696c77', '#e45649', '#50a14f', '#c18401', '#4078f2', '#a626a4', '#0184bc', '#383a42']),
};

// What the server sent, on top of the defaults. The server already cleans the
// values, so this only guards against a missing or malformed reply.
export function withDefaults(settings) {
  const known = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  return Object.fromEntries(Object.entries(CONSOLE_DEFAULTS).map(([key, fallback]) => [key, known[key] === undefined ? fallback : known[key]]));
}

export function terminalOptions(settings) {
  return {
    theme: (THEMES[settings.theme] || THEMES.homelabrrr).colors,
    fontFamily: fontStack(settings.fontFamily),
    fontSize: settings.fontSize,
    lineHeight: settings.lineHeight,
    cursorStyle: settings.cursorStyle,
    cursorBlink: settings.cursorBlink,
    scrollback: settings.scrollback,
    screenReaderMode: settings.screenReader,
  };
}
