import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../api.js';
import ErrorCallout from './ErrorCallout.jsx';
import Modal from './Modal.jsx';
import { Button } from './sections.jsx';
import FileEditor from './files/FileEditor.jsx';
import FileList from './files/FileList.jsx';
import ImagePreview from './files/ImagePreview.jsx';
import PathField from './files/PathField.jsx';
import { ICONS, IconButton } from './files/icons.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import { normalizeApiError } from '../utils/apiError.js';
import { SORT_KEYS, describeEntries, filterEntries, formatSize, nextSort, sortEntries, toggleSelection } from '../utils/fileList.js';
import { MAX_IMAGE_BYTES, MAX_TEXT_BYTES, imageType, looksLikeImage, readText } from '../utils/fileText.js';
import { createFolderCache } from '../utils/folderCache.js';
import { vmIdentityKey } from '../utils/nodeRef.js';
import { readRecentFolders, saveRecentFolders, visitFolder } from '../utils/recentFolders.js';
import { baseName, folderProblem, isFolder, joinPath, parentOf } from '../utils/remotePath.js';
import { isSftpSessionExpired } from '../utils/sftpSession.js';
import { createSftpNavigation } from '../utils/sftpNavigation.js';
import { freeName, planUploads, takenNames } from '../utils/sftpUpload.js';
import { isTouch } from '../utils/touchDevice.js';

const SORT = 'homelabrrr.filesSort';
function savedSort() {
  try {
    const { key, down } = JSON.parse(localStorage.getItem(SORT));
    if (SORT_KEYS.includes(key)) return { key, down: !!down };
  } catch { /* none yet, or storage blocked */ }
  return { key: 'name', down: false };
}

function saveAs(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Files whose name is taken: ask once for all of them.
function ReplaceDialog({ names, others, onChoose, onClose }) {
  const one = names.length === 1;
  return (
    <Modal title={one ? 'Replace this file?' : 'Replace these files?'} onClose={onClose} size="sm">
      <div className="space-y-4 p-5">
        <p className="break-words text-sm text-gray-300">
          {one ? <><span className="font-mono text-gray-100">{names[0]}</span> is already in this folder.</> : `${names.length} of your files are already in this folder:`}
        </p>
        {!one && (
          <ul className="max-h-40 overflow-y-auto border border-gray-800 bg-gray-950 px-3 py-2 font-mono text-xs text-gray-300">
            {names.map((name, i) => <li key={i} className="break-all py-0.5">{name}</li>)}
          </ul>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button autoFocus onClick={onClose}>Cancel</Button>
          {others > 0 && <Button onClick={() => onChoose('skip')}>{one ? 'Skip it' : 'Skip them'}</Button>}
          <Button onClick={() => onChoose('keep')}>Keep both</Button>
          <Button kind="danger" onClick={() => onChoose('replace')}>Replace</Button>
        </div>
      </div>
    </Modal>
  );
}

const NOT_SHOWN = {
  size: ({ size }) => `This file is ${size ? formatSize(size) : 'too large'}. Text up to 1 MB and images up to 16 MB can be opened here.`,
  binary: () => 'This is neither text nor an image, so there is nothing to show here.',
  encoding: () => 'This text is not in UTF-8. Editing it here would damage it.',
};
function NotShownDialog({ file, onDownload, onClose }) {
  return (
    <Modal title="Download this file?" onClose={onClose} size="sm">
      <div className="space-y-4 p-5">
        <p className="break-all font-mono text-sm text-gray-100">{file.name}</p>
        <p className="text-sm text-gray-300">{NOT_SHOWN[file.why](file)}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" autoFocus onClick={onDownload}>Download</Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * The files of a VM, over the login of its console. `active` is false while the
 * terminal covers them, or the whole console is hidden. The browser stays mounted
 * then, so the folder, the scroll position and a file in the editor are still
 * there afterwards, but it must not catch keys or ask anything. `focused` is
 * false in the other half of a split. `terminalFolder()` resolves to the folder
 * the terminal is in, where that is known.
 */
export default function SFTPBrowser({ vm, token, onReconnect, active = true, focused = true, onUnsaved, terminalFolder }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { user } = useAuth();
  const [currentPath, setCurrentPath] = useState('.');
  const [home, setHome] = useState('');
  const [entries, setEntries] = useState([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sessionExpired, setSessionExpired] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [mkdirName, setMkdirName] = useState('');
  const [showMkdir, setShowMkdir] = useState(false);
  const [renaming, setRenaming] = useState(null); // { name, value }
  const [clash, setClash] = useState(null); // { uploads, names, target }
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [typing, setTyping] = useState(null); // how the path field starts, see PathField
  const [terminal, setTerminal] = useState(''); // the folder the terminal is in
  const [sort, setSort] = useState(savedSort);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [deleting, setDeleting] = useState(''); // "Deleting 2 of 5…"
  const [downloading, setDownloading] = useState('');
  const [marked, setMarked] = useState(null); // { name }
  const [opening, setOpening] = useState(''); // the file that is being fetched
  const [opened, setOpened] = useState(null); // { kind: 'text' | 'image', … }
  const [notShown, setNotShown] = useState(null); // { name, size, why }
  const fileInputRef = useRef(null);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);
  const navigationRef = useRef(createSftpNavigation());
  const currentPathRef = useRef(currentPath);
  const tokenRef = useRef(token);
  const fetching = useRef(null); // the request for the file that is being opened
  const lastChecked = useRef(null);
  const mutationsDisabled = loading || !initialLoaded || sessionExpired || reconnecting || !!deleting;

  const expire = useCallback(() => {
    navigationRef.current.invalidate();
    setLoading(false);
    setTyping(null);
    setSessionExpired(true);
  }, []);

  const [cache] = useState(() => createFolderCache(async (path, signal) => {
    const used = tokenRef.current;
    try {
      const { data } = await api.post('/sftp/ls', { token: used, path }, { signal });
      return data;
    } catch (e) {
      if (isSftpSessionExpired(e) && used === tokenRef.current) expire();
      throw e;
    }
  }));

  // `known` takes a listing from a moment ago, which the path field fetched.
  const loadDir = useCallback(async (path, { activeToken = token, known = false } = {}) => {
    await navigationRef.current.load(path, (signal) => {
      tokenRef.current = activeToken;
      return known ? cache.get(path, signal) : cache.fetch(path, signal);
    }, {
      onStart: () => {
        setLoading(true);
        setError('');
        setRenaming(null);
        setShowMkdir(false);
        setMkdirName('');
        setDragOver(false);
      },
      onSuccess: (data, confirmedPath) => {
        setEntries(data.entries);
        setTruncated(!!data.truncated);
        if (path === '.') setHome(confirmedPath);
        if (confirmedPath !== currentPathRef.current) {
          setFilter('');
          setSelected(new Set());
          setMarked(null);
          lastChecked.current = null;
          if (listRef.current) listRef.current.scrollTop = 0;
        }
        currentPathRef.current = confirmedPath;
        setCurrentPath(confirmedPath);
        setSessionExpired(false);
        setInitialLoaded(true);
      },
      onError: (e) => setError(normalizeApiError(e, 'Could not open this folder')),
      onFinish: () => setLoading(false),
    }, activeToken);
  }, [token, cache]);

  // Something changed on the server, here or in the terminal.
  const lookAgain = useCallback((options) => {
    cache.clear();
    return loadDir(currentPathRef.current, options);
  }, [cache, loadDir]);

  const reconnect = async () => {
    if (!onReconnect || reconnecting) return;
    navigationRef.current.invalidate();
    setLoading(false);
    setReconnecting(true);
    setError('');
    try {
      const nextToken = await onReconnect();
      setSessionExpired(false);
      await lookAgain({ activeToken: nextToken });
    } catch (e) {
      if (!isSftpSessionExpired(e)) setError(normalizeApiError(e, 'Failed to reconnect'));
    } finally {
      setReconnecting(false);
    }
  };

  useEffect(() => {
    if (navigationRef.current.setToken(token)) loadDir(currentPathRef.current);
  }, [loadDir, token]);

  // Look again when the files come back into view: the terminal may have changed them.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current && initialLoaded && !uploading && !deleting) lookAgain();
    if (!active) setTyping(null);
    wasActive.current = active;
  }, [active, initialLoaded, lookAgain, uploading, deleting]);

  // With the focus in here, "/" and Ctrl+L reach the path field.
  useEffect(() => {
    const root = rootRef.current;
    if (!active || !focused || root.contains(document.activeElement) || document.activeElement?.matches('input, textarea, select')) return;
    const text = isTouch() ? null : root.querySelector('section textarea'); // a file in the editor
    (text || root).focus({ preventScroll: true });
  }, [active, focused]);

  useEffect(() => {
    const navigation = navigationRef.current;
    return () => { navigation.invalidate(); fetching.current?.abort(); };
  }, []);

  const vmKey = vmIdentityKey(vm);
  const [recent, setRecent] = useState(() => readRecentFolders(user?.id, vmKey));
  useEffect(() => {
    if (!initialLoaded || currentPath === home || currentPath === '/') return;
    const next = visitFolder(readRecentFolders(user?.id, vmKey), currentPath);
    saveRecentFolders(user?.id, vmKey, next);
    setRecent(next);
  }, [initialLoaded, currentPath, home, user?.id, vmKey]);

  const startTyping = (start) => {
    setTyping(start);
    setTerminal('');
    // Asked each time: somebody may have changed folders since.
    terminalFolder?.().then(setTerminal, () => {});
  };
  const places = [
    ...(terminal ? [{ path: terminal, hint: 'Terminal' }] : []),
    ...recent.map((path) => ({ path, hint: 'Recent' })),
    ...(home ? [{ path: home, hint: 'Home' }] : []),
  ].filter(({ path }, i, all) => path !== currentPath && all.findIndex((other) => other.path === path) === i);

  const noteExpiredSession = (e, fallback, target) => {
    if (!target.isSessionCurrent()) return false;
    if (isSftpSessionExpired(e)) {
      expire();
      return true;
    }
    if (target.isCurrent()) setError(normalizeApiError(e, fallback));
    return false;
  };

  // ── Opening a file ──

  const openFile = async (entry, { folder = currentPath, quiet = false } = {}) => {
    const target = navigationRef.current.getMutationTarget(folder, tokenRef.current);
    if (!target) return;
    fetching.current?.abort();
    const controller = new AbortController();
    fetching.current = controller;
    const { name, size } = entry;
    const path = joinPath(folder, name);
    const max = looksLikeImage(name) ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES;
    const refuse = (why) => { if (!quiet) setNotShown({ name, size, why }); };
    setError('');
    if (size > max) { refuse('size'); return; }
    setOpening(name);
    try {
      const { data, headers } = await api.post('/sftp/read', { token: tokenRef.current, path, max }, { responseType: 'blob', signal: controller.signal });
      const bytes = new Uint8Array(await data.arrayBuffer());
      if (controller.signal.aborted || !target.isCurrent()) return;
      const type = imageType(bytes, name);
      const { text, original, problem } = type ? {} : bytes.length > MAX_TEXT_BYTES ? { problem: 'size' } : readText(bytes);
      if (problem) { refuse(problem); return; }
      setOpened(type ? { kind: 'image', name, path, blob: new Blob([bytes], { type }) }
        : { kind: 'text', name, path, text, original, hash: headers['x-file-hash'] });
    } catch (e) {
      if (controller.signal.aborted) return;
      const code = e.response?.data?.code;
      if (code === 'SFTP_FILE_TOO_LARGE') refuse('size');
      else noteExpiredSession(code === 'SFTP_PERMISSION_DENIED' ? `This login may not read ${name}.` : e, `Could not open ${name}`, target);
    } finally {
      if (fetching.current === controller) { fetching.current = null; setOpening(''); }
    }
  };

  const openEntry = (entry) => {
    if (isFolder(entry)) loadDir(joinPath(currentPath, entry.name));
    else openFile(entry);
  };

  // Where a typed path leads. A file is shown in its folder, and opened if that
  // is possible. Returns what to say when there is no such thing.
  const openPath = async (path, signal) => {
    const name = baseName(path);
    const find = (listing) => listing?.entries.find((entry) => entry.name === name);
    let folder = path;
    let file = find(cache.peek(parentOf(path))?.listing);
    if (!file || isFolder(file) || file.type === 'symlink') file = null;
    try {
      if (!file) {
        try { await cache.get(path, signal); } catch (e) {
          // The server says the same about a file and about nothing at all.
          if (![400, 404].includes(e.response?.status) || path === '/') throw e;
          folder = parentOf(path);
          file = find(await cache.get(folder, signal));
          if (!file) return `There is no “${name}” in ${folder}.`;
        }
      } else folder = parentOf(path);
    } catch (e) {
      return signal?.aborted || isSftpSessionExpired(e) ? '' : folderProblem(folder, e);
    }
    await loadDir(folder, { known: true });
    if (!file) return '';
    setMarked({ name });
    openFile(file, { folder: currentPathRef.current, quiet: true });
    return '';
  };

  const closeFile = () => {
    setMarked({ name: opened.name });
    setOpened(null);
  };

  // ── Saving ──

  // The session may have run out while somebody was typing. Sign in again and go
  // on, rather than leave them with text they cannot save.
  const send = async (path, bytes, { hash, replace } = {}) => {
    const post = (useToken) => {
      const form = new FormData();
      form.append('token', useToken);
      form.append('path', path);
      if (replace) form.append('replace', '1');
      else if (hash) form.append('hash', hash);
      form.append('file', new Blob([bytes]), 'file');
      return api.post('/sftp/save', form);
    };
    let reply;
    try { reply = await post(tokenRef.current); } catch (e) {
      if (!isSftpSessionExpired(e) || !onReconnect) throw e;
      tokenRef.current = await onReconnect();
      setSessionExpired(false);
      reply = await post(tokenRef.current);
    }
    cache.clear();
    if (navigationRef.current.getMutationTarget(currentPathRef.current, tokenRef.current)) loadDir(currentPathRef.current, { activeToken: tokenRef.current });
    return reply.data;
  };
  const saveFile = async (path, bytes, options) => (await send(path, bytes, options)).hash;
  const saveCopy = async (name, folder, bytes) => {
    const taken = new Set((await cache.fetch(folder)).entries.map((entry) => entry.name));
    for (;;) {
      const free = taken.has(name) ? freeName(name, taken) : name;
      try {
        const { path, hash } = await send(joinPath(folder, free), bytes);
        return { name: free, path, hash };
      } catch (e) {
        if (e.response?.data?.code !== 'SFTP_DESTINATION_EXISTS') throw e;
        taken.add(free); // appeared since
      }
    }
  };

  // ── Actions on files ──

  const download = async (files) => {
    const target = navigationRef.current.getMutationTarget(currentPath, token);
    if (!target || !files.length) return;
    setError('');
    for (const [i, { name }] of files.entries()) {
      setDownloading(files.length > 1 ? `Downloading ${i + 1} of ${files.length}…` : `Downloading ${name}…`);
      try {
        const { data } = await api.get('/sftp/download', { params: { token, path: joinPath(target.path, name) }, responseType: 'blob' });
        saveAs(data, name);
      } catch (e) {
        noteExpiredSession(e, `Could not download ${name}`, target);
        break;
      }
    }
    setDownloading('');
  };
  const downloadSelected = () => {
    const files = chosen.filter((entry) => !isFolder(entry));
    if (files.length < chosen.length) toast.info('Only files can be downloaded. The folders are left out.');
    download(files);
  };

  const remove = async (list) => {
    const target = navigationRef.current.getMutationTarget(currentPath, token);
    if (!target || !list.length) return;
    const one = list.length === 1 ? list[0] : null;
    const what = describeEntries(list);
    const sure = await confirm({
      title: one ? (isFolder(one) ? 'Delete this folder?' : 'Delete this file?') : `Delete ${what}?`,
      message: one ? `${one.name} is deleted from the server for good.`
        : `They are deleted from the server for good.${list.some(isFolder) ? ' Folders with something in them stay.' : ''}`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!sure || !target.isCurrent()) return;
    setError('');
    const failed = [];
    try {
      for (const [i, { name, type }] of list.entries()) {
        if (!one) setDeleting(`Deleting ${i + 1} of ${list.length}…`);
        try {
          await api.post('/sftp/delete', { token, path: joinPath(target.path, name), isDirectory: type === 'directory' });
        } catch (e) {
          if (one || isSftpSessionExpired(e) || !target.isCurrent()) { noteExpiredSession(e, `Could not delete ${name}`, target); return; }
          failed.push({ name, reason: normalizeApiError(e).title });
          if (!e.response || e.response.status >= 502) break; // the server is gone, so the rest would fail too
        }
        if (!target.isCurrent()) return;
      }
      await lookAgain();
      if (!target.isCurrent()) return;
      setSelected(new Set(failed.map(({ name }) => name)));
      if (!failed.length) { if (!one) toast.success(`Deleted ${what}`); return; }
      setError({
        title: failed.length === 1 ? `${failed[0].name} could not be deleted` : `${failed.length} of ${list.length} could not be deleted`,
        detail: failed.slice(0, 3).map(({ name, reason }) => (reason.includes(name) ? reason : `${name}: ${reason}`)).join('\n'),
      });
    } finally {
      setDeleting('');
    }
  };

  const pickFiles = (files) => {
    const target = navigationRef.current.getMutationTarget(currentPath, token);
    if (!target || uploading || !files.length) return;
    const uploads = files.map((file) => ({ file, name: file.name }));
    const names = takenNames(uploads, entries);
    if (names.length) setClash({ uploads, names, target });
    else uploadFiles(target, planUploads(uploads, entries, 'keep'));
  };

  const uploadFiles = async (target, queue) => {
    if (!queue.length || uploading) return;
    setUploading(true);
    setError('');
    const appeared = []; // on the server since the folder was listed
    let uploaded = 0;
    try {
      for (const [i, { file, name, replace }] of queue.entries()) {
        if (!target.isCurrent()) return;
        // `token` and `path` go in first: the backend reads them off the front
        // of the multipart stream to authorize the upload before it forwards
        // any of the file itself.
        const form = new FormData();
        form.append('token', token);
        form.append('path', target.path);
        if (replace) form.append('replace', '1');
        form.append('file', file, name);
        setUploadProgress({ name, index: i + 1, total: queue.length, percent: 0 });
        try {
          await api.post('/sftp/upload', form, {
            headers: { 'Content-Type': 'multipart/form-data' },
            onUploadProgress: (e) => {
              if (!e.total) return;
              const percent = Math.round((e.loaded / e.total) * 100);
              setUploadProgress((p) => (p ? { ...p, percent } : p));
            },
          });
          uploaded += 1;
        } catch (e) {
          if (e.response?.data?.code !== 'SFTP_DESTINATION_EXISTS') throw e;
          appeared.push({ file, name });
        }
      }
      if (uploaded) toast.success(uploaded === 1 && queue.length === 1 ? `Uploaded ${queue[0].name}` : `Uploaded ${uploaded} files`);
      if (target.isCurrent()) await lookAgain();
      if (appeared.length && target.isCurrent()) setClash({ uploads: appeared, names: appeared.map(({ name }) => name), target });
    } catch (e) {
      noteExpiredSession(e, 'Upload failed', target);
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const createDir = async () => {
    const target = navigationRef.current.getMutationTarget(currentPath, token);
    if (!target || !mkdirName.trim()) return;
    setError('');
    try {
      await api.post('/sftp/mkdir', { token, path: joinPath(target.path, mkdirName.trim()) });
      if (!target.isCurrent()) return;
      setMkdirName('');
      setShowMkdir(false);
      await lookAgain();
    } catch (e) {
      noteExpiredSession(e, 'Could not create the folder', target);
    }
  };

  const renameEntry = async () => {
    const { name, value } = renaming;
    const target = navigationRef.current.getMutationTarget(currentPath, token);
    const nextName = value.trim();
    if (!target || !nextName || nextName === name) return setRenaming(null);
    if (nextName.includes('/') || nextName === '.' || nextName === '..') {
      setError('The new name cannot contain a path.');
      return;
    }
    setError('');
    try {
      await api.post('/sftp/rename', { token, path: joinPath(target.path, name), name: nextName });
      if (target.isCurrent()) await lookAgain();
    } catch (e) {
      noteExpiredSession(e, 'Could not rename it', target);
    }
  };

  const onDragOver = (e) => {
    e.preventDefault();
    if (navigationRef.current.getMutationTarget(currentPath, token) && !uploading && !opened) setDragOver(true);
  };
  const onDragLeave = () => setDragOver(false);
  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    if (!opened) pickFiles(Array.from(e.dataTransfer.files));
  };

  const onKeyDown = (e) => {
    if (!active || opened || typing || e.altKey || e.target.closest('[role="dialog"], [role="menu"]')) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      startTyping({});
    } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.target.matches('input:not([type="checkbox"])')) {
      e.preventDefault();
      startTyping({ text: '/' });
    }
  };

  // ── What is shown ──

  const shown = useMemo(() => filterEntries(sortEntries(entries, sort), filter), [entries, sort, filter]);
  // Only what can be seen: nothing hidden by the filter is ever deleted.
  const chosen = useMemo(() => shown.filter(({ name }) => selected.has(name)), [shown, selected]);
  const sortBy = (key) => {
    const next = nextSort(sort, key);
    setSort(next);
    try { localStorage.setItem(SORT, JSON.stringify(next)); } catch { /* storage blocked */ }
  };
  const toggle = (name, range) => {
    setSelected(toggleSelection(selected, shown.map((entry) => entry.name), name, range ? lastChecked.current : null));
    lastChecked.current = name;
  };
  const actionsFor = (entry) => [
    ...(isFolder(entry) ? [] : [{ label: 'Download', icon: ICONS.download, disabled: mutationsDisabled || !!downloading, onSelect: () => download([entry]) }]),
    { label: 'Rename', icon: ICONS.edit, disabled: mutationsDisabled, onSelect: () => setRenaming({ name: entry.name, value: entry.name }) },
    null,
    { label: 'Delete', icon: ICONS.trash, danger: true, disabled: mutationsDisabled, onSelect: () => remove([entry]) },
  ];

  const bytes = chosen.reduce((sum, entry) => sum + (isFolder(entry) ? 0 : entry.size || 0), 0);
  const summary = deleting || downloading
    || (chosen.length ? `${chosen.length} selected${bytes ? `, ${formatSize(bytes)}` : ''}`
      : loading && initialLoaded ? 'Loading…'
        : filter.trim() ? `${shown.length} of ${entries.length} match`
          : truncated ? `Only the first ${entries.length} entries are shown`
            : describeEntries(entries));

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={`relative h-full min-h-0 outline-none! ${dragOver ? 'ring-2 ring-inset ring-blue-500/50' : ''}`}
      onKeyDown={onKeyDown}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="flex h-full min-h-0 flex-col" inert={!!opened}>
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-800 bg-gray-900 px-3 py-2 pointer-coarse:px-2">
          <PathField
            here={currentPath === '.' ? '/' : currentPath} home={home || '/'} cache={cache} places={places} typing={typing} onTyping={startTyping}
            onOpen={openPath} onDone={(focus) => { setTyping(null); if (focus && !opened) rootRef.current.focus({ preventScroll: true }); }}
          />
          <input
            type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" aria-label="Filter this folder"
            onKeyDown={(e) => { if (e.key === 'Escape' && filter) { e.stopPropagation(); setFilter(''); } }}
            autoComplete="off" autoCapitalize="off" spellCheck="false"
            className="h-9 w-36 min-w-0 border border-gray-800 bg-gray-950 px-3 text-xs text-gray-100 scheme-dark @max-2xl:flex-1 pointer-coarse:h-11"
          />
          <IconButton label="Refresh" icon={ICONS.refresh} onClick={() => lookAgain()} />
          <IconButton label="New folder" icon={ICONS.newFolder} onClick={() => setShowMkdir(!showMkdir)} disabled={mutationsDisabled} />
          <Button kind="primary" onClick={() => fileInputRef.current?.click()} disabled={mutationsDisabled || uploading} className="h-9 pointer-coarse:h-11">
            {uploading ? 'Uploading…' : 'Upload'}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            disabled={mutationsDisabled || uploading}
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files);
              e.target.value = ''; // or the browser says nothing when the same file is picked again
              pickFiles(files);
            }}
          />
        </div>

        {showMkdir && (
          <form className="flex shrink-0 items-center gap-2 border-b border-gray-800 bg-gray-900 px-3 py-2" onSubmit={(e) => { e.preventDefault(); createDir(); }}>
            <input
              value={mkdirName} onChange={(e) => setMkdirName(e.target.value)} placeholder="New folder name" aria-label="New folder name" autoFocus
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setShowMkdir(false); setMkdirName(''); } }}
              autoComplete="off" autoCapitalize="off" spellCheck="false" className="input min-w-0 flex-1 !py-1.5"
            />
            <Button type="submit" kind="primary" disabled={mutationsDisabled}>Create</Button>
            <Button onClick={() => { setShowMkdir(false); setMkdirName(''); }}>Cancel</Button>
          </form>
        )}

        {uploadProgress && (
          <div className="shrink-0 border-b border-gray-800 bg-gray-900 px-4 py-2">
            <div className="flex items-center justify-between gap-3 text-xs text-gray-400">
              <span className="truncate">
                Uploading <span className="text-gray-100">{uploadProgress.name}</span>
                {uploadProgress.total > 1 && ` (${uploadProgress.index} of ${uploadProgress.total})`}
              </span>
              {/* At 100% the browser is done sending but the backend is still
                  flushing to the guest — say so instead of sitting on "100%". */}
              <span className="shrink-0 font-mono">{uploadProgress.percent === 100 ? 'Writing…' : `${uploadProgress.percent}%`}</span>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden bg-gray-800">
              <div className="h-full bg-orange-600 transition-[width] duration-150" style={{ width: `${uploadProgress.percent}%` }} />
            </div>
          </div>
        )}

        {error && <div className="shrink-0 whitespace-pre-line px-3 py-2"><ErrorCallout error={error} /></div>}

        {sessionExpired && (
          <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-gray-800 bg-gray-900 px-4 py-2 text-xs text-gray-200">
            <p className="min-w-0 flex-1">The file browser session expired. Reconnect to keep browsing.</p>
            {onReconnect && <Button kind="primary" onClick={reconnect} disabled={reconnecting}>{reconnecting ? 'Reconnecting…' : 'Reconnect'}</Button>}
          </div>
        )}

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
          {initialLoaded ? <>
            <FileList
              entries={shown} sort={sort} onSort={sortBy} selected={selected} onToggle={toggle}
              onToggleAll={() => setSelected(chosen.length === shown.length ? new Set() : new Set(shown.map(({ name }) => name)))}
              renaming={renaming} onRenaming={setRenaming} onRename={renameEntry} marked={marked} opening={opening}
              onOpen={openEntry} onUp={currentPath === '/' ? null : () => loadDir(parentOf(currentPath))} actions={actionsFor}
            />
            {!shown.length && !loading && (
              <p className="border-t border-gray-800 p-8 text-center text-sm text-gray-400">
                {filter.trim() ? `Nothing here matches “${filter.trim()}”.` : 'This folder is empty. Drop files here, or use Upload.'}
              </p>
            )}
          </> : loading && <p className="p-8 text-center text-sm text-gray-400">Loading…</p>}
        </div>

        <div className="flex min-h-11 shrink-0 items-center gap-2 border-t border-gray-800 bg-gray-900 px-4 pointer-coarse:min-h-14 pointer-coarse:px-3">
          <p role="status" className="min-w-0 flex-1 truncate text-xs text-gray-400">{summary}</p>
          {chosen.length > 0 && <>
            <Button onClick={() => setSelected(new Set())}>Clear</Button>
            <Button onClick={downloadSelected} disabled={mutationsDisabled || !!downloading || chosen.every(isFolder)}>Download</Button>
            <Button kind="danger" onClick={() => remove(chosen)} disabled={mutationsDisabled}>Delete</Button>
          </>}
        </div>
      </div>

      {opened?.kind === 'text' && <FileEditor file={opened} home={home} active={active} onSave={saveFile} onCopy={saveCopy} onClose={closeFile} onUnsaved={onUnsaved} />}
      {opened?.kind === 'image' && <ImagePreview file={opened} active={active} onClose={closeFile} onDownload={() => saveAs(opened.blob, opened.name)} />}

      {/* Not while the terminal covers the files: a hidden dialog would still take its keys. */}
      {active && notShown && (
        <NotShownDialog file={notShown} onClose={() => setNotShown(null)} onDownload={() => { setNotShown(null); download([notShown]); }} />
      )}
      {active && clash && (
        <ReplaceDialog
          names={clash.names}
          others={clash.uploads.length - clash.names.length}
          onClose={() => setClash(null)}
          onChoose={(choice) => {
            const { uploads, names, target } = clash;
            setClash(null);
            uploadFiles(target, planUploads(uploads, [...entries, ...names.map((name) => ({ name }))], choice));
          }}
        />
      )}

      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center border-2 border-dashed border-orange-600 bg-orange-500/10">
          <p className="text-sm font-medium text-gray-100">Drop files to upload</p>
        </div>
      )}
    </div>
  );
}
