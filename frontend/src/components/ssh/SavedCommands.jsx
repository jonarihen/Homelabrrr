import { useEffect, useRef, useState } from 'react';
import api from '../../api.js';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { findCommands, nameFor } from '../../utils/savedCommands.js';
import { isTouch } from '../../utils/touchDevice.js';
import ErrorCallout from '../ErrorCallout.jsx';
import { Loading } from '../Callout.jsx';
import Field, { Checkbox, Input, Textarea } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button, IconButton } from '../sections.jsx';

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
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState(''); // why it was not saved
  const list = useRef(null);
  useEffect(() => { api.get(url).then(({ data }) => setCommands(data), setError); }, []);

  const matches = findCommands(commands || [], query);
  const edit = (command) => { setRefused(''); setEditing(command); };
  const use = ({ command, run }) => onUse(command, run);
  const saveLast = async () => {
    const command = await lastCommand();
    if (command) edit({ name: nameFor(command), command, run: false });
    else toast.info('No command found in the terminal. Run one first, or write it here.');
  };
  const save = async () => {
    setSaving(true);
    setRefused('');
    const { id, name, command, run } = editing;
    try {
      const { data } = await (id ? api.put(`${url}/${id}`, { name, command, run }) : api.post(url, { name, command, run }));
      setCommands((all) => [...all.filter((item) => item.id !== data.id), data]);
      setEditing(null);
    } catch (err) { setRefused(err.response?.data?.error || 'Could not save the command. Try again.'); }
    finally { setSaving(false); }
  };
  const remove = async () => {
    const { name } = commands.find(({ id }) => id === editing.id);
    if (!await confirm({ title: 'Delete saved command?', message: `${name} is taken off your list. Nothing changes on your VMs.`, confirmLabel: 'Delete', danger: true })) return;
    try {
      await api.delete(`${url}/${editing.id}`);
      setCommands((all) => all.filter(({ id }) => id !== editing.id));
      setEditing(null);
    } catch (err) { toast.error(err.response?.data?.error || 'Could not delete the command. Try again.'); }
  };
  // From the search field down into the list, and back.
  const move = (event) => {
    // This dialog is the search: Enter takes the first match.
    if (event.key === 'Enter' && event.target.type === 'search' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (matches.length) use(matches[0]);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    const rows = [...(list.current?.querySelectorAll('[data-command]') || [])];
    const next = rows.indexOf(document.activeElement) + step;
    event.preventDefault();
    if (next < 0) event.currentTarget.querySelector('input')?.focus();
    else rows[next]?.focus();
  };

  // One dialog for the list and for writing, so that closing it leads back to the terminal.
  const draft = (changes) => setEditing((current) => ({ ...current, ...changes }));
  if (editing) {
    return (
      <Modal
        title={editing.id ? 'Edit command' : 'Save a command'} onClose={onClose} onSubmit={save}
        actions={<>
          {editing.id && <Button kind="danger" className="mr-auto" onClick={remove}>Delete</Button>}
          <Button onClick={() => edit(null)}>Cancel</Button>
          <Button kind="primary" type="submit" busy={saving}>Save command</Button>
        </>}
      >
        <Field label="Name"><Input autoFocus={!isTouch()} required maxLength={64} value={editing.name} onChange={(event) => draft({ name: event.target.value })} autoComplete="off" /></Field>
        <Field label="Command" hint="Kept as plain text in the portal. Leave passwords and tokens out.">
          <Textarea mono required rows={3} maxLength={4000} value={editing.command} onChange={(event) => draft({ command: event.target.value })} autoCapitalize="none" autoCorrect="off" spellCheck="false" />
        </Field>
        <Checkbox label="Run at once" hint="Presses Enter after it. Otherwise it waits at the prompt, so you can change it first." checked={editing.run} onChange={(event) => draft({ run: event.target.checked })} />
        <ErrorCallout error={refused} />
      </Modal>
    );
  }
  return (
    <Modal
      title="Saved commands" onClose={onClose}
      actions={commands && <><Button onClick={saveLast}>Save the last command</Button><Button onClick={() => edit({ name: '', command: '', run: false })}>Write a new one</Button></>}
    >
      <div className={commands ? 'space-y-4' : 'p-5'} onKeyDown={move}>
        {commands?.length > 0 && <Input autoFocus={!isTouch()} type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search your commands" placeholder="Search" autoComplete="off" autoCapitalize="none" spellCheck="false" />}
        <ErrorCallout error={error} fallback="Could not load your commands. Close this and try again." />
        {!commands && !error && <Loading />}
        {commands?.length === 0 && <p className="text-sm text-gray-400">Keep the commands you type often, and put them at the prompt with one tap on every VM.</p>}
        {commands?.length > 0 && !matches.length && <p role="status" className="text-sm text-gray-400">Nothing matches “{query}”.</p>}
        {matches.length > 0 && (
          <ul ref={list} aria-label="Saved commands" className="max-h-[45vh] divide-y divide-gray-800 overflow-y-auto border border-gray-800">
            {matches.map((item) => (
              <li key={item.id} className="flex items-stretch">
                <button type="button" data-command onClick={() => use(item)} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left hover:bg-gray-700 focus-visible:bg-gray-700 active:bg-gray-700">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-gray-100">{item.name}</span>
                    <span className="block truncate font-mono text-xs text-gray-400">{item.command}</span>
                  </span>
                  <span className="shrink-0 text-xs text-gray-400">{item.run ? 'Runs' : 'Inserts'}</span>
                </button>
                <IconButton label={`Edit ${item.name}`} icon="M4 20l5-1 12-12-4-4L5 15zM14 6l4 4" onClick={() => edit(item)} className="h-auto! w-11 border-l-gray-800" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
