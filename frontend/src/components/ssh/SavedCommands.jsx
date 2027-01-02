import { useEffect, useRef, useState } from 'react';
import api from '../../api.js';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { findCommands, nameFor } from '../../utils/savedCommands.js';
import { isTouch } from '../../utils/touchDevice.js';
import ErrorCallout from '../ErrorCallout.jsx';
import Field from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button } from '../sections.jsx';

const url = '/preferences/commands';

/**
 * The commands somebody keeps, to put at the prompt with one tap. `onUse(text, run)`
 * closes this first. `lastCommand()` reads the terminal for one to save.
 */
export default function SavedCommands({ onUse, onClose, lastCommand }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [commands, setCommands] = useState(null); // null until loaded
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // { id?, name, command, run }
  const list = useRef(null);
  useEffect(() => { api.get(url).then(({ data }) => setCommands(data), setError); }, []);

  const matches = findCommands(commands || [], query);
  const use = ({ command, run }) => onUse(command, run);
  const saveLast = async () => {
    const command = await lastCommand();
    if (command) setEditing({ name: nameFor(command), command, run: false });
    else toast.info('No command found in the terminal. Run one first, or write it here.');
  };
  const saved = (command) => {
    setCommands((all) => [...all.filter(({ id }) => id !== command.id), command]);
    setEditing(null);
  };
  const remove = async () => {
    if (!await confirm({ title: 'Delete saved command?', message: `${editing.name} is taken off your list. Nothing changes on your VMs.`, confirmLabel: 'Delete', danger: true })) return;
    try {
      await api.delete(`${url}/${editing.id}`);
      setCommands((all) => all.filter(({ id }) => id !== editing.id));
      setEditing(null);
    } catch (err) { toast.error(err.response?.data?.error || 'Could not delete the command. Try again.'); }
  };
  // From the search field down into the list, and back.
  const move = (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    const rows = [...list.current.querySelectorAll('[data-command]')];
    const next = rows.indexOf(document.activeElement) + step;
    event.preventDefault();
    if (next < 0) event.currentTarget.querySelector('input')?.focus();
    else rows[next]?.focus();
  };

  if (editing) {
    return (
      <Modal title={editing.id ? 'Edit command' : 'Save a command'} onClose={onClose}>
        <CommandForm key={editing.id || 'new'} command={editing} onSaved={saved} onCancel={() => setEditing(null)} onDelete={editing.id ? remove : undefined} />
      </Modal>
    );
  }
  return (
    <Modal title="Saved commands" onClose={onClose}>
      <div onKeyDown={move}>
        {commands?.length > 0 && (
          <form className="p-4 pb-0" onSubmit={(event) => { event.preventDefault(); if (matches.length) use(matches[0]); }}>
            <input autoFocus={!isTouch()} type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search your commands" placeholder="Search" autoComplete="off" autoCapitalize="none" spellCheck="false" className="input" />
          </form>
        )}
        <div className="p-4">
          {error && <ErrorCallout error={error} fallback="Could not load your commands. Close this and try again." />}
          {!commands && !error && <div role="status" aria-label="Loading" className="h-24 animate-pulse bg-gray-800" />}
          {commands?.length === 0 && <p className="text-sm text-gray-300">Keep the commands you type often, and put them at the prompt with one tap on every VM.</p>}
          {commands?.length > 0 && !matches.length && <p role="status" className="text-sm text-gray-300">Nothing matches “{query}”.</p>}
          {matches.length > 0 && (
            <ul ref={list} aria-label="Saved commands" className="max-h-[45vh] divide-y divide-gray-800 overflow-y-auto border border-gray-800">
              {matches.map((item) => (
                <li key={item.id} className="flex items-stretch">
                  <button type="button" data-command onClick={() => use(item)} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left hover:bg-gray-800 focus-visible:bg-gray-800 active:bg-gray-800">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-gray-100">{item.name}</span>
                      <span className="block truncate font-mono text-xs text-gray-400">{item.command}</span>
                    </span>
                    <span className="shrink-0 text-xs text-gray-400">{item.run ? 'Runs' : 'Inserts'}</span>
                  </button>
                  <button type="button" onClick={() => setEditing(item)} aria-label={`Edit ${item.name}`} title="Edit" className="grid w-11 shrink-0 place-items-center border-l border-gray-800 text-gray-400 hover:bg-gray-800 hover:text-white">
                    <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 20l5-1 12-12-4-4L5 15zM14 6l4 4" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {commands && (
          <div className="flex flex-wrap gap-2 border-t border-gray-800 p-4">
            <Button onClick={saveLast}>Save the last command</Button>
            <Button onClick={() => setEditing({ name: '', command: '', run: false })}>Write a new one</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

function CommandForm({ command, onSaved, onCancel, onDelete }) {
  const [form, setForm] = useState(command);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    const body = { name: form.name, command: form.command, run: form.run };
    try { onSaved((await (form.id ? api.put(`${url}/${form.id}`, body) : api.post(url, body))).data); }
    catch (err) { setError(err.response?.data?.error || 'Could not save the command. Try again.'); setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-4 p-4">
      <Field label="Name"><input autoFocus={!isTouch()} required maxLength={64} value={form.name} onChange={(event) => set({ name: event.target.value })} autoComplete="off" className="input" /></Field>
      <Field label="Command">
        <textarea required rows={3} maxLength={4000} value={form.command} onChange={(event) => set({ command: event.target.value })} autoCapitalize="none" autoCorrect="off" spellCheck="false" className="input font-mono" />
        <p className="mt-1.5 text-xs text-gray-400">Kept as plain text in the portal. Leave passwords and tokens out.</p>
      </Field>
      <label className="flex items-start gap-2.5 text-sm text-gray-100 pointer-coarse:min-h-11">
        <input type="checkbox" checked={form.run} onChange={(event) => set({ run: event.target.checked })} className="mt-0.5 accent-orange-600" />
        <span>Run at once<span className="block text-xs text-gray-400">Presses Enter after it. Otherwise it waits at the prompt, so you can change it first.</span></span>
      </label>
      {error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2 text-xs text-red-300">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {onDelete && <Button kind="danger" className="mr-auto" onClick={onDelete}>Delete</Button>}
        <Button onClick={onCancel}>Cancel</Button>
        <Button kind="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save command'}</Button>
      </div>
    </form>
  );
}
