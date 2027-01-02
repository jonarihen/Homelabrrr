import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router-dom';
import api from '../../api.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConsoleSessions } from '../../contexts/ConsoleSessionsContext.jsx';
import useSupportStatus from '../../hooks/useSupportStatus.js';
import { mainLinks } from '../../utils/navSections.js';
import { isSearchKey, remember, searchEntries } from '../../utils/portalSearch.js';
import { usePhone } from '../../utils/touchDevice.js';
import SearchDialog from './SearchDialog.jsx';

const SearchContext = createContext(null);

/** Opens the search: `open({ query, leave })`. Null where there is none, such as before signing in. */
export const usePortalSearch = () => useContext(SearchContext);

const recentKey = (user) => `homelabrrr.search.recent.${user.id}`;
function readRecent(user) {
  try {
    const list = JSON.parse(localStorage.getItem(recentKey(user)));
    return Array.isArray(list) ? list.filter((entry) => entry?.key && entry.title && Array.isArray(entry.detail)) : [];
  } catch { return []; }
}
function storeRecent(user, list) {
  try { localStorage.setItem(recentKey(user), JSON.stringify(list)); } catch { /* storage blocked: nothing is remembered */ }
}

// A console opened alone in a browser tab: leaving that page would end it.
const isConsolePage = (path) => ['/vnc/:node/:vmid', '/ssh/:node/:vmid'].some((pattern) => matchPath(pattern, path));

/**
 * The search of the whole portal. `workspace` is the minimized SSH workspace.
 * `inWorkspace`: one is open, where Ctrl+K switches servers instead (Workspace.jsx).
 */
export default function PortalSearch({ workspace, inWorkspace, children }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const phone = usePhone();
  const { openSshSession } = useConsoleSessions();
  const { visible: support } = useSupportStatus();
  const [asked, setAsked] = useState(null); // how it was opened, null while closed
  const [index, setIndex] = useState(null);
  const [failed, setFailed] = useState(false);
  const allowed = !!user && !user.twoFactorSetupRequired && !(user.require2fa && !user.twoFactorEnabled) && !isConsolePage(pathname);

  const open = useCallback((options = {}) => setAsked(options), []);
  const close = useCallback(() => setAsked(null), []);

  // What was loaded last stays on screen while a newer answer is on its way.
  const load = useCallback(() => {
    setFailed(false);
    api.get('/search').then(({ data }) => setIndex(data)).catch(() => setFailed(true));
  }, []);
  const isOpen = !!asked && allowed;
  useEffect(() => { if (isOpen) load(); }, [isOpen, load]);

  // Listens from the moment the page is there, not some time after it was drawn.
  useLayoutEffect(() => {
    if (!allowed || inWorkspace) return undefined;
    const onKey = (event) => {
      // A console that has the keyboard has used the key already; Ctrl+K belongs to the shell.
      if (event.defaultPrevented || !isSearchKey(event) || (event.ctrlKey && event.target.closest?.('.xterm'))) return;
      event.preventDefault();
      if (!document.querySelector('[role="dialog"]')) open();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [allowed, inWorkspace, open]);

  const entries = useMemo(
    () => (isOpen ? searchEntries({ index, user, pages: mainLinks(user, { support }), workspace, inWorkspace }) : []),
    [isOpen, index, user, support, workspace, inWorkspace],
  );

  const choose = (entry) => {
    const { leave } = asked;
    close();
    storeRecent(user, remember(readRecent(user), entry));
    if (entry.restore) workspace.restore();
    else if (entry.ssh && !phone) openSshSession(entry.ssh);
    else (leave || navigate)(entry.ssh ? `/ssh/${entry.ssh.nodeRef}/${entry.ssh.vmid}?name=${encodeURIComponent(entry.ssh.name)}` : entry.to);
  };

  return (
    <SearchContext.Provider value={allowed ? open : null}>
      {children}
      {isOpen && (
        <SearchDialog entries={entries} recent={readRecent(user).filter((entry) => !inWorkspace || !entry.ssh)} startWith={asked.query || ''} pathname={pathname}
          loaded={!!index} failed={failed} onRetry={load} onChoose={choose} onClose={close} />
      )}
    </SearchContext.Provider>
  );
}
