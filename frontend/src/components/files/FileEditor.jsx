import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { UNSAVED_FILE, useUnloadGuard } from '../../hooks/useUnsavedChangesGuard.js';
import { indentLines, indentUnit, readText, saveProblem, writeText } from '../../utils/fileText.js';
import { parentOf, shellQuote } from '../../utils/remotePath.js';
import { isTouch } from '../../utils/touchDevice.js';
import { Button, IconButton } from '../sections.jsx';
import { FINGER_ICON, ICONS } from './icons.jsx';

/** What is open instead of the list: a bar with the name and what can be done, and the content. */
export function FileView({ name, path, status, onClose, actions, onKeyDown, children }) {
  return (
    // Takes the focus when its bar is clicked, so that the keys still arrive here.
    <section aria-label={name} tabIndex={-1} onKeyDown={onKeyDown} className="absolute inset-0 z-20 flex flex-col bg-gray-950 outline-none!">
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-gray-800 bg-gray-900 pr-3 pointer-coarse:min-h-12">
        <IconButton label="Close the file" icon={ICONS.close} onClick={onClose} className={FINGER_ICON} />
        <div className="min-w-0 flex-1">
          <p title={path} className="truncate font-mono text-xs text-gray-100">{name}</p>
          <p role="status" className="truncate text-xs text-gray-400 empty:hidden">{status}</p>
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

const countLines = (text) => { let lines = 1; for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines += 1; return lines; };

/**
 * A text file, in a plain text field. `onSave(path, bytes, { hash, replace })`
 * writes it, only if the file on the server still has `hash`; `onCopy(name,
 * folder, bytes)` saves it under a name that is free. Both return the new hash.
 */
export default function FileEditor({ file, home, active, onSave, onCopy, onClose, onUnsaved }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [at, setAt] = useState({ name: file.name, path: file.path });
  const [unsaved, setUnsaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const [problem, setProblem] = useState(null);
  const [wrap, setWrap] = useState(false);
  const [lines, setLines] = useState(() => countLines(file.text));
  const field = useRef(null);
  const numbers = useRef(null);
  // What the server has: the text, how its lines end, and the hash of its bytes.
  const server = useRef({ text: file.text, original: file.original, hash: file.hash });
  const unit = useRef(indentUnit(file.text, file.name));
  const tabLeaves = useRef(false);
  const asked = useRef(false); // Ctrl+S while the last save was still on its way

  useUnloadGuard(unsaved);
  useEffect(() => { onUnsaved(unsaved); return () => onUnsaved(false); }, [unsaved, onUnsaved]);
  useLayoutEffect(() => {
    field.current.setSelectionRange(0, 0);
    // On a phone this would open the keyboard before anything was read.
    if (active && !isTouch()) field.current.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changed = () => {
    const text = field.current.value;
    setUnsaved(text !== server.current.text);
    setLines(countLines(text));
    setSaved('');
  };

  // `send` gets the bytes and returns the hash of the file they are in now.
  const save = async (send) => {
    if (saving) return;
    const text = field.current.value;
    const bytes = writeText(text, server.current.original);
    setSaving(true);
    setProblem(null);
    try {
      const hash = await send(bytes);
      server.current = { text, original: readText(bytes).original, hash };
      changed(); // somebody may have gone on typing
      setSaved('Saved');
    } catch (error) {
      setProblem(saveProblem(error));
    } finally {
      setSaving(false);
    }
  };
  const saveHere = (replace = false) => save((bytes) => onSave(at.path, bytes, { hash: server.current.hash, replace }));
  const saveRest = useEffectEvent(() => { if (unsaved && !problem) saveHere(); });
  useEffect(() => {
    if (saving || !asked.current) return;
    asked.current = false;
    saveRest();
  }, [saving]);
  const saveCopy = (folder) => save(async (bytes) => {
    const copy = await onCopy(at.name, folder, bytes);
    toast.success(`Saved a copy as ${copy.path}. You are editing the copy now.`);
    // Somebody without the rights has one more step to do.
    setProblem(folder === home && parentOf(at.path) !== home ? { kind: 'copied', title: 'To put the copy in place, run this in the terminal:', command: `sudo cp ${shellQuote(copy.path)} ${shellQuote(at.path)}` } : null);
    setAt(copy);
    return copy.hash;
  });
  const close = async () => { if (!unsaved || await confirm(UNSAVED_FILE)) onClose(); };

  const onKeyDown = (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (saving) asked.current = true;
      else if (unsaved) saveHere();
    }
  };
  const onTextKey = (event) => {
    if (event.nativeEvent.isComposing) return;
    // Tab belongs to the text here. Escape first gives it back to the keyboard user.
    const leaving = tabLeaves.current;
    tabLeaves.current = event.key === 'Escape' || (leaving && event.key === 'Shift');
    if (event.key !== 'Tab' || leaving || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    const { value, selectionStart, selectionEnd } = field.current;
    const change = indentLines(value, selectionStart, selectionEnd, unit.current, event.shiftKey);
    if (!change) return;
    field.current.setSelectionRange(change.from, change.to);
    // The one way to change the text that the browser can undo. An empty insert is a delete to it.
    const done = change.insert ? document.execCommand('insertText', false, change.insert) : document.execCommand('delete');
    if (!done) { field.current.setRangeText(change.insert, change.from, change.to); changed(); }
    field.current.setSelectionRange(change.start, change.end);
  };

  const status = saving ? 'Saving…' : unsaved ? 'Not saved yet' : saved;
  const folder = parentOf(at.path);
  return (
    <FileView
      name={at.name} path={at.path} status={status} onClose={close} onKeyDown={onKeyDown}
      actions={<>
        <Button aria-pressed={wrap} onClick={() => setWrap(!wrap)} className="aria-pressed:bg-gray-700">Wrap lines</Button>
        <Button kind="primary" busy={saving} disabled={!unsaved} onClick={() => saveHere()} title="Ctrl+S">Save</Button>
      </>}
    >
      {problem && (
        <div role={problem.kind === 'copied' ? 'status' : 'alert'} className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-l-2 border-gray-800 border-l-yellow-500 bg-gray-900 px-4 py-3">
          <div className="min-w-0 flex-1 basis-64 text-[13px]">
            <p className="font-medium text-gray-100">{problem.title}</p>
            {problem.detail && <p className="mt-0.5 text-gray-400">{problem.detail}</p>}
            {problem.command && <p className="mt-1 select-all break-all font-mono text-gray-100">{problem.command}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {problem.kind === 'changed' && <Button kind="danger" disabled={saving} onClick={() => saveHere(true)}>Overwrite</Button>}
            {problem.kind === 'changed' && <Button disabled={saving} onClick={() => saveCopy(folder)}>Save a copy</Button>}
            {problem.kind === 'refused' && <Button disabled={saving} onClick={() => saveCopy(home)}>Save a copy in {home}</Button>}
            <Button onClick={() => setProblem(null)}>{problem.kind === 'copied' ? 'Close' : 'Not now'}</Button>
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1 font-mono text-[13px] leading-5 pointer-coarse:text-base pointer-coarse:leading-6">
        {/* inert also keeps the numbers out of the browser's own search. */}
        {!wrap && (
          <div inert className="shrink-0 select-none overflow-hidden border-r border-gray-800 bg-gray-900 text-right text-gray-500">
            <pre ref={numbers} className="whitespace-pre px-2.5 py-3 pointer-coarse:px-1.5">{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
          </div>
        )}
        <textarea
          ref={field} defaultValue={file.text} onInput={changed} onKeyDown={onTextKey}
          onScroll={(event) => { if (numbers.current) numbers.current.style.transform = `translateY(${-event.target.scrollTop}px)`; }}
          wrap={wrap ? 'soft' : 'off'} aria-label={`Content of ${at.name}`} aria-description="Tab indents. Press Escape and then Tab to leave the text."
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck="false"
          className="min-h-0 min-w-0 flex-1 resize-none bg-gray-950 p-3 text-gray-100 outline-none! scheme-dark [tab-size:4]"
        />
      </div>
    </FileView>
  );
}
