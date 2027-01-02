import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createFolderLoader } from '../../utils/folderCache.js';
import { completeOnTab, folderProblem, joinPath, splitTyped, suggestNames, typedPath } from '../../utils/remotePath.js';
import { Button, IconButton } from '../sections.jsx';
import { FINGER_ICON, FileIcon, FolderIcon, ICONS } from './icons.jsx';

const SHOWN = 100;

/**
 * The open folder as clickable parts, and a text field in their place while
 * somebody types a path. `typing` is null, or how the field starts: { text } to
 * begin with that, {} for the open folder. `places` are folders to offer before
 * anything is typed, as { path, hint }. `onDone(focus)` ends it; with `focus` the
 * keyboard was still in here and needs another place to go.
 */
export default function PathField({ here, typing, onTyping, ...field }) {
  if (typing) return <PathInput here={here} start={typing.text} {...field} />;
  return <PathParts here={here} onOpen={field.onOpen} onEdit={() => onTyping({})} />;
}

function PathParts({ here, onOpen, onEdit }) {
  const strip = useRef(null);
  // The folder that is open matters more than where the path begins.
  useLayoutEffect(() => { strip.current.scrollLeft = strip.current.scrollWidth; }, [here]);
  const parts = here.split('/').filter((part) => part && part !== '.');
  const part = 'shrink-0 px-0.5 py-1.5 text-gray-400 hover:text-gray-100 aria-[current]:text-gray-100 pointer-coarse:min-h-11 pointer-coarse:min-w-8 pointer-coarse:px-1';
  return (
    <div className="flex h-9 min-w-0 flex-1 basis-60 items-center border border-gray-700 bg-gray-800 @max-2xl:basis-full pointer-coarse:h-12">
      {/* The space after the last part opens the field too, as in a browser. */}
      <nav aria-label="Folder" ref={strip} onClick={(event) => { if (event.target === event.currentTarget) onEdit(); }} className="flex h-full min-w-0 flex-1 cursor-text items-center overflow-x-auto whitespace-nowrap pl-2 font-mono text-[13px] [scrollbar-width:none]">
        <button type="button" aria-label="Root folder" onClick={() => onOpen('/')} className={part}>/</button>
        {parts.map((name, i) => {
          const last = i === parts.length - 1;
          return (
            <span key={i} className="flex shrink-0 items-center">
              {i > 0 && <span aria-hidden="true" className="text-gray-500">/</span>}
              <button type="button" aria-current={last ? 'location' : undefined} onClick={() => onOpen(`/${parts.slice(0, i + 1).join('/')}`)} className={part}>{name}</button>
            </span>
          );
        })}
      </nav>
      <IconButton label="Type a path" icon={ICONS.edit} onClick={onEdit} className={`h-full! ${FINGER_ICON}`} />
    </div>
  );
}

function PathInput({ here, home, cache, places, onOpen, onDone, start }) {
  const [text, setText] = useState(start ?? (here === '/' ? '/' : `${here}/`));
  const [typed, setTyped] = useState(start !== undefined); // anything changed yet
  const [pointed, setPointed] = useState(null); // the option chosen with the arrows
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState('');
  const [, answered] = useState(0);
  const root = useRef(null);
  const input = useRef(null);
  const list = useRef(null);
  const request = useRef(null);
  const listId = useId();

  const where = { here, home };
  const { start: before, part, folder } = splitTyped(text, where);
  const known = cache.peek(folder);
  const names = suggestNames(known?.listing?.entries || [], part, before);
  const offered = typed ? [] : places;
  const options = [
    ...offered.map(({ path, hint }) => ({ name: path, path, hint, folder: true, at: -1 })),
    ...names.map((name) => ({ ...name, path: joinPath(folder, name.name) })),
  ].slice(0, SHOWN);
  const count = offered.length + names.length;
  // The best match is what Enter opens, once there is something to match.
  const active = pointed ?? (typed && part && options.length ? 0 : -1);

  const [loader] = useState(() => createFolderLoader(cache, (path, error) => {
    setProblem(error && !cache.peek(path) ? folderProblem(path, error) : '');
    answered((n) => n + 1);
  }));
  const soon = useRef(true); // the first folder, and one that was just completed
  useEffect(() => {
    loader.want(folder, { soon: soon.current });
    soon.current = false;
  }, [loader, folder, text]);
  useEffect(() => () => { loader.stop(); request.current?.abort(); }, [loader]);

  useLayoutEffect(() => {
    input.current.focus();
    if (start === undefined) input.current.select();
  }, [start]);
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const type = (next) => {
    setText(next);
    setTyped(true);
    setPointed(null);
    setProblem('');
  };
  const open = async (path) => {
    request.current?.abort();
    request.current = new AbortController();
    const { signal } = request.current;
    loader.stop();
    setOpening(true);
    setProblem('');
    const message = await onOpen(path, signal);
    if (signal.aborted) return;
    setOpening(false);
    if (message) setProblem(message);
    else onDone(root.current.contains(document.activeElement));
  };
  const fill = (option) => {
    soon.current = true;
    const name = option.hint ? option.name : before + option.name;
    type(option.folder && !name.endsWith('/') ? `${name}/` : name);
    requestAnimationFrame(() => { if (input.current) input.current.scrollLeft = input.current.scrollWidth; });
  };
  // "~" and ".." are shorthands: the typed text says where they lead.
  const pathOf = (option) => (option.hint || (option.name !== '~' && option.name !== '..') ? option.path : typedPath(before + option.name, where));

  const go = () => { if (!opening) open(active >= 0 ? pathOf(options[active]) : typedPath(text, where)); };

  const onKeyDown = (event) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDone(true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go();
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setPointed(active < 0 ? (step > 0 ? 0 : options.length - 1) : (active + step + options.length) % options.length);
    } else if (event.key === 'Tab' && !event.shiftKey) {
      const next = completeOnTab(part, options, active, pointed !== null);
      if (!next) return;
      event.preventDefault();
      if (next.part !== undefined) type(before + next.part);
      else if (next.take !== undefined) fill(options[next.take]);
      else setPointed(next.choose);
    }
  };
  const onBlur = (event) => {
    // Another window in front leaves the field active: people go there to copy a path.
    if (event.currentTarget.contains(event.relatedTarget) || document.activeElement === input.current || opening) return;
    onDone(false);
  };

  const status = problem
    || (opening && 'Opening…')
    || (known?.error && folderProblem(folder, known.error))
    || (count > options.length && `${options.length} of ${count} shown. Keep typing to see fewer.`)
    || (count && `${count} ${count === 1 ? 'suggestion' : 'suggestions'}`)
    || (!known && `Looking in ${folder}…`)
    || (part ? `Nothing in ${folder} matches “${part}”.` : 'This folder is empty.');

  return (
    <div ref={root} onBlur={onBlur} className="relative flex min-w-0 flex-1 basis-60 items-center gap-2 @max-2xl:basis-full">
      <input
        ref={input} type="text" value={text} onChange={(event) => type(event.target.value)} onKeyDown={onKeyDown}
        role="combobox" aria-label="Path of a folder or file" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck="false" enterKeyHint="go"
        className="h-9 min-w-0 flex-1 border border-gray-700 bg-gray-800 px-3 font-mono text-[13px] text-gray-100 focus:border-orange-600 focus:outline-none pointer-coarse:h-12"
      />
      <Button onMouseDown={(event) => event.preventDefault()} onClick={go} disabled={opening} className="h-9 pointer-coarse:h-12">Open</Button>
      {/* Pressing here must not take the focus, or the field would close first. */}
      <div onMouseDown={(event) => event.preventDefault()} className="absolute inset-x-0 top-full z-30 mt-1 border border-gray-700 bg-gray-800">
        <ul ref={list} id={listId} role="listbox" aria-label="Suggestions" className="max-h-[min(18rem,40dvh)] overflow-y-auto overscroll-contain">
          {options.map((option, i) => (
            <li
              key={`${option.hint || ''}${option.path}`} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onClick={() => (option.folder && !option.hint ? fill(option) : open(option.path))}
              className="flex min-h-8 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-[13px] text-gray-400 hover:bg-gray-700 aria-selected:bg-gray-700 aria-selected:text-gray-100 pointer-coarse:min-h-11 pointer-coarse:text-sm"
            >
              {option.folder ? <FolderIcon /> : <FileIcon />}
              {/* A whole path that is too long is cut at the front: its end tells them apart. */}
              <span dir={option.hint ? 'rtl' : undefined} className="min-w-0 flex-1 truncate text-left font-mono"><bdi><Match text={option.name} at={option.at} length={part.length} /></bdi></span>
              {option.hint && <span className="shrink-0 font-sans text-gray-400">{option.hint}</span>}
            </li>
          ))}
        </ul>
        <p className={`flex justify-between gap-4 px-3 py-1.5 text-xs text-gray-400 ${options.length ? 'border-t border-gray-800' : ''}`}>
          <span role="status" className={problem || (known?.error && !opening) ? 'text-gray-100' : ''}>{status}</span>
          <span className="shrink-0 @max-2xl:hidden pointer-coarse:hidden">Tab completes, Enter opens, Esc cancels</span>
        </p>
      </div>
    </div>
  );
}

function Match({ text, at, length }) {
  if (at < 0 || !length) return text;
  return <>{text.slice(0, at)}<b className="font-semibold text-orange-400">{text.slice(at, at + length)}</b>{text.slice(at + length)}</>;
}
