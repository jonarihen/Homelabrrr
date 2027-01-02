import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api.js';
import { useConsoleSettings } from '../../contexts/ConsoleSettingsContext.jsx';
import { CONSOLE_DEFAULTS, FONTS, FONT_SIZE, THEMES, TOUCH_FONT_SIZE, fontStack } from '../../utils/consoleSettings.js';
import { useTouch } from '../../utils/touchDevice.js';
import KeyBarSettings from './KeyBarSettings.jsx';

function Row({ label, help, children }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 border-t border-gray-800 py-2.5 first:border-t-0">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm text-gray-100">{label}</label>
        {help && <p className="mt-0.5 text-xs text-gray-400">{help}</p>}
      </div>
      <div className="shrink-0">{children(id)}</div>
    </div>
  );
}

function Group({ title, children }) {
  return (
    <section className="border border-gray-800 bg-gray-900 px-4 pb-2 pt-3">
      <h3 className="mb-1 font-mono text-[11px] uppercase tracking-[0.12em] text-gray-400">{title}</h3>
      {children}
    </section>
  );
}

const selectCls = 'border border-gray-700 bg-gray-800 px-2.5 py-1.5 text-sm text-white focus:border-blue-500 focus:outline-none';

function Preview({ settings }) {
  const { colors } = THEMES[settings.theme] || THEMES.homelabrrr;
  const cursor = { block: { background: colors.cursor }, bar: { borderLeft: `2px solid ${colors.cursor}` }, underline: { borderBottom: `2px solid ${colors.cursor}` } }[settings.cursorStyle];
  const C = ({ name, children }) => <span style={{ color: colors[name] }}>{children}</span>;
  return (
    <pre aria-label="Preview" role="img" className="overflow-hidden border border-gray-800 p-3" style={{ background: colors.background, color: colors.foreground, fontFamily: fontStack(settings.fontFamily), fontSize: settings.fontSize, lineHeight: settings.lineHeight }}>
      <C name="green">you@web-01</C>:<C name="blue">~/app</C>$ git status{'\n'}
      On branch <C name="magenta">main</C>, <C name="yellow">2 files changed</C>{'\n'}
      <C name="cyan">compose.yml</C>  <C name="red">- 80</C>  <C name="green">+ 8080</C>{'\n'}
      <C name="green">you@web-01</C>:<C name="blue">~/app</C>$ <span className={settings.cursorBlink ? 'aaris-led--pulse' : ''} style={cursor}>&nbsp;</span>
    </pre>
  );
}

// Every personal console setting. Changes apply to open terminals at once and
// save themselves.
export default function ConsoleSettingsForm() {
  const { settings, loaded, saveState, update } = useConsoleSettings();
  const [keys, setKeys] = useState([]);
  const touch = useTouch();
  useEffect(() => { api.get('/ssh/keys').then((r) => setKeys(Array.isArray(r.data) ? r.data : [])).catch(() => {}); }, []);

  if (!loaded) return <p className="p-4 text-sm text-gray-400">Loading…</p>;
  const set = (key) => (value) => update({ [key]: value });
  const select = (key, options) => (id) => (
    <select id={id} value={settings[key]} onChange={(event) => set(key)(event.target.value)} className={selectCls}>
      {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  );
  const flag = (key) => (id) => <input id={id} type="checkbox" checked={settings[key]} onChange={(event) => set(key)(event.target.checked)} className="h-4 w-4 accent-orange-600" />;
  const slider = (key, { min, max, step, unit = '' }) => (id) => (
    <span className="flex items-center gap-3">
      <input id={id} type="range" min={min} max={max} step={step} value={settings[key]} onChange={(event) => set(key)(Number(event.target.value))} className="w-32 accent-orange-600" />
      <output htmlFor={id} className="w-14 text-right font-mono text-xs tabular-nums text-gray-300">{settings[key]}{unit}</output>
    </span>
  );
  const defaults = touch ? { ...CONSOLE_DEFAULTS, fontSize: TOUCH_FONT_SIZE.fallback } : CONSOLE_DEFAULTS;
  const changed = Object.keys(defaults).some((key) => settings[key] !== defaults[key]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p role="status" className={`text-xs ${saveState === 'error' ? 'text-red-400' : 'text-gray-400'}`}>
          {{ saving: 'Saving…', saved: 'Saved', error: 'Could not save. Your change is kept until you reload.' }[saveState] || 'Changes save themselves and apply to open terminals.'}
        </p>
        <button type="button" disabled={!changed} onClick={() => update(defaults)} className="text-xs text-gray-400 hover:text-white disabled:opacity-40">Reset to defaults</button>
      </div>

      <Group title="Appearance">
        <div className="py-2"><Preview settings={settings} /></div>
        <Row label="Theme">{select('theme', Object.entries(THEMES).map(([key, { label }]) => [key, label]))}</Row>
        <Row label="Font" help={FONTS[settings.fontFamily]?.local ? 'Used if it is installed on your computer.' : undefined}>{select('fontFamily', Object.entries(FONTS).map(([key, { label }]) => [key, label]))}</Row>
        <Row label="Font size" help={touch ? 'Only on this device. You can also pinch the terminal.' : undefined}>{slider('fontSize', { ...(touch ? TOUCH_FONT_SIZE : FONT_SIZE), step: 1, unit: ' px' })}</Row>
        <Row label="Line height">{slider('lineHeight', { min: 1, max: 1.8, step: 0.05 })}</Row>
        <Row label="Cursor">{select('cursorStyle', [['block', 'Block'], ['bar', 'Bar'], ['underline', 'Underline']])}</Row>
        <Row label="Blinking cursor">{flag('cursorBlink')}</Row>
      </Group>

      {touch && <Group title="Key bar"><KeyBarSettings /></Group>}

      <Group title="Mouse and scrolling">
        <Row label="Scroll speed" help="Lines per notch of the mouse wheel.">{slider('scrollSpeed', { min: 1, max: 10, step: 1 })}</Row>
        <Row label="Wheel in full-screen programs" help="For programs without mouse support, such as less or vim. nano scrolls its text.">{select('wheelInApps', [['lines', 'Scroll by lines'], ['pages', 'Scroll by pages'], ['off', 'Do nothing']])}</Row>
        <Row label="Mouse scrolling in tmux" help="Switches on tmux mouse mode for sessions you open from the tmux menu.">{flag('tmuxMouse')}</Row>
        <Row label="Open links with">{select('linkClick', [['click', 'A click'], ['ctrl', 'Ctrl or Cmd + click']])}</Row>
        <Row label="Lines to keep" help="How far you can scroll back.">{slider('scrollback', { min: 500, max: 50000, step: 500 })}</Row>
      </Group>

      <Group title="Copy and paste">
        <p className="py-1.5 text-xs text-gray-400">In a program that uses the mouse, hold Shift (Option on a Mac) to select text.</p>
        <Row label="Ctrl+C and Ctrl+V copy and paste" help="Ctrl+C still interrupts when nothing is selected. Ctrl+Shift+C and V always work.">{flag('shortcutCopyPaste')}</Row>
        <Row label="Copy as soon as text is selected">{flag('copyOnSelect')}</Row>
        <Row label="Right-click">{select('rightClick', [['menu', 'Browser menu'], ['paste', 'Copy selection or paste']])}</Row>
        <Row label="Let programs copy to my clipboard" help="Used by tmux, vim and Claude Code. They can never read it.">{flag('remoteClipboard')}</Row>
        <Row label="Terminal bell">{select('bell', [['off', 'Ignore'], ['flash', 'Flash the border']])}</Row>
      </Group>

      <Group title="Keyboard and screen reader">
        <p className="py-1.5 text-xs text-gray-400">Tab and Esc go to the server. Ctrl+Shift+F takes the keyboard out of the terminal, into its search field.</p>
        <Row label="Screen reader support" help="Announces new output and lets a screen reader go through it line by line.">{flag('screenReader')}</Row>
      </Group>

      <Group title="Signing in">
        <Row label="Connect right away" help="Skips the sign-in form when the VM's details are saved and your key has no passphrase.">{flag('autoConnect')}</Row>
        <Row label="Start in tmux in workspaces" help="On a new server, open or create a tmux session for this workspace if tmux is installed.">{flag('workspaceTmux')}</Row>
        <Row label="Default user name" help="Suggested for a VM you have not signed in to before.">{(id) => (
          <input key={settings.defaultUsername} id={id} defaultValue={settings.defaultUsername} onBlur={(event) => set('defaultUsername')(event.target.value.trim())} placeholder="root" autoComplete="off" maxLength={64} className={`${selectCls} w-36`} />
        )}</Row>
        <Row label="Default key">{(id) => (keys.length ? (
          <select id={id} value={settings.defaultKeyId ?? ''} onChange={(event) => set('defaultKeyId')(event.target.value ? Number(event.target.value) : null)} className={selectCls}>
            <option value="">First in the list</option>
            {keys.map((key) => <option key={key.id} value={key.id}>{key.name}</option>)}
          </select>
        ) : <Link id={id} to="/ssh-keys" className="text-sm text-orange-400 hover:text-orange-300">Add a key</Link>)}</Row>
      </Group>
    </div>
  );
}
