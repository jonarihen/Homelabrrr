import { useContext, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { MinimizedWorkspace } from '../contexts/MinimizedWorkspace.js';
import useSupportStatus from '../hooks/useSupportStatus.js';
import { makeCan, sectionIdForPath, visibleSections } from '../utils/navSections.js';
import ChangelogPanel from './ChangelogPanel.jsx';
import InstallApp from './InstallApp.jsx';
import { activateModal } from '../utils/modalFocus.js';

// Rows big enough for a thumb on touch screens.
const navItem = 'group flex items-center gap-2.5 pr-3 pointer-coarse:min-h-11 border-l-2 font-mono text-[11px] pointer-coarse:text-xs uppercase tracking-[0.08em] text-gray-400 hover:text-gray-100 hover:bg-gray-800 transition-colors';
const ICONS = {
  install: 'M12 3v11m0 0l-4-4m4 4l4-4M4 17v4h16v-4',
  terminal: 'M3 4h18v16H3zM6 8l4 4-4 4m7 0h5',
  home: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  chip: 'M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2z',
  plus: 'M12 4.5v15m7.5-7.5h-15',
  globe: 'M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418',
  key: 'M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z',
  bolt: 'M13.5 2.25L4.5 13.5h6l-1.5 8.25 10.5-12h-6l0-7.5z',
  heart: 'M12 21s-8.25-4.5-8.25-10.125a4.5 4.5 0 018.25-2.4 4.5 4.5 0 018.25 2.4C20.25 16.5 12 21 12 21z',
  user: 'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z',
};
const activeNav = 'border-l-orange-600 bg-gray-800 text-gray-100';
const inactiveNav = 'border-l-transparent';

// One admin section is open at a time. Remembered because the shell remounts
// on every page outside /admin.
const OPEN_SECTION_KEY = 'homelabrrr.nav.openSection';
function readOpenSection() {
  try { return localStorage.getItem(OPEN_SECTION_KEY); } catch { return null; }
}
function storeOpenSection(id) {
  try {
    if (id) localStorage.setItem(OPEN_SECTION_KEY, id);
    else localStorage.removeItem(OPEN_SECTION_KEY);
  } catch { /* storage blocked: the menu still works, it just isn't remembered */ }
}

// Until the first page is up. Most pages mount the shell anew, so it cannot tell.
let arriving = true;

export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const workspace = useContext(MinimizedWorkspace);
  // Hidden until the owner has at least one support method switched on.
  const { visible: supportVisible } = useSupportStatus();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // The drawer is open only for the path it was opened on, so any navigation closes it.
  const [drawerPath, setDrawerPath] = useState(null);
  const drawerOpen = drawerPath === pathname;
  const drawerRef = useRef(null);
  const navRef = useRef(null);
  const menuButtonRef = useRef(null);
  const shellRef = useRef(null);
  const mainRef = useRef(null);
  const shownRef = useRef(null);
  const navigationType = useNavigationType();
  const [openSection, setOpenSection] = useState(() => sectionIdForPath(pathname) ?? readOpenSection());

  // The section holding the current page opens itself, however it was reached.
  useEffect(() => {
    const id = sectionIdForPath(pathname);
    if (!id) return;
    setOpenSection(id);
    storeOpenSection(id);
  }, [pathname]);

  const toggleSection = (id) => {
    const next = openSection === id ? null : id;
    setOpenSection(next);
    storeOpenSection(next);
  };

  // Any navigation — including Back/forward onto the path the drawer was
  // opened on — closes the drawer and forgets the stored path.
  useEffect(() => {
    setDrawerPath(null);
  }, [pathname]);

  // Below lg the open drawer is a modal: focus trap, Escape, scroll lock and
  // focus return to the menu button all come from the shared Modal helper.
  // A passive effect, so React's post-commit focus restore cannot undo the return.
  useEffect(() => {
    if (!drawerOpen) return undefined;
    const close = () => setDrawerPath(null);
    const desktop = window.matchMedia('(min-width: 64rem)');
    if (desktop.matches) { close(); return undefined; }
    desktop.addEventListener('change', close);
    const release = activateModal({ dialog: drawerRef.current, content: navRef.current, trigger: menuButtonRef.current, onClose: close });
    return () => { desktop.removeEventListener('change', close); release(); };
  }, [drawerOpen]);

  // A new page takes the focus: a link in the menu would keep it, or nothing
  // would have it. Left alone when the page has put it somewhere itself, or when
  // it is outside the shell, as in a console window.
  useEffect(() => {
    if (shownRef.current === pathname) return;
    shownRef.current = pathname;
    const loaded = arriving && navigationType === 'POP'; // the browser puts the focus at the top
    arriving = false;
    const { activeElement, body } = document;
    const main = mainRef.current;
    if (loaded || main.contains(activeElement) || (activeElement !== body && !shellRef.current.contains(activeElement))) return;
    const target = main.querySelector('h1') || main;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, [pathname, navigationType]);

  const sections = visibleSections(makeCan(user));
  const mainLinks = [
    { to: '/welcome', label: 'Overview', icon: ICONS.home },
    { to: '/dashboard', label: 'My VMs', icon: ICONS.chip },
    (user?.isAdmin || user?.canProvision || user?.canCreateVms) && { to: '/provision', label: 'New VM', icon: ICONS.plus },
    { to: '/websites', label: 'Websites', icon: ICONS.globe },
    { to: '/ssh', label: 'SSH Workspaces', icon: ICONS.terminal, workspace },
    { to: '/ssh-keys', label: 'SSH Keys', icon: ICONS.key },
    { to: '/energy', label: 'Energy & Budget', icon: ICONS.bolt },
    supportVisible && { to: '/support', label: 'Support the Lab', icon: ICONS.heart },
    { to: '/account', label: 'Account', icon: ICONS.user },
  ].filter(Boolean);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    // No bg on the shell — body paints the page color and the AARIS grid sits
    // behind it; an opaque wrapper here would blank the grid on every page.
    <div ref={shellRef} className="flex flex-col lg:flex-row h-dvh overflow-hidden">
      <a href="#main" onClick={(event) => { event.preventDefault(); mainRef.current.focus(); }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:bg-gray-950 focus:px-4 focus:py-2 focus:text-sm focus:text-gray-100">
        Skip to content
      </a>
      {/* Top bar — below lg only; opens the sidebar as an off-canvas drawer */}
      <header className="lg:hidden shrink-0 flex items-center gap-3 px-4 py-2.5 pointer-coarse:py-1.5 bg-gray-900 border-b border-gray-800">
        <button
          ref={menuButtonRef}
          type="button"
          onClick={() => setDrawerPath(pathname)}
          aria-expanded={drawerOpen}
          aria-controls="app-sidebar"
          aria-label="Open navigation"
          className="w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 border border-gray-700 text-gray-300 hover:text-gray-100 hover:border-orange-600 flex items-center justify-center transition-colors"
        >
          <Icon d="M4 6h16M4 12h16M4 18h16" />
        </button>
        <span className="aaris-display text-gray-100 text-sm leading-none">Homelabrrr</span>
        {workspace && <RestoreWorkspace workspace={workspace} compact />}
      </header>

      {/* Backdrop above the console layer (z-40) so console windows cannot
          intercept taps meant to dismiss the drawer, and below app modals
          (z-50) which stay on top of both. */}
      {drawerOpen && <div className="lg:hidden fixed inset-0 z-[45] bg-black/70" aria-hidden="true" onClick={() => setDrawerPath(null)} />}

      {/* Sidebar — static column at lg+, off-canvas drawer below */}
      <aside
        ref={drawerRef}
        id="app-sidebar"
        role={drawerOpen ? 'dialog' : undefined}
        aria-modal={drawerOpen || undefined}
        aria-label={drawerOpen ? 'Navigation' : undefined}
        tabIndex={drawerOpen ? -1 : undefined}
        className={`w-56 max-lg:w-72 max-lg:max-w-[85vw] [@media(max-height:30rem)]:overflow-y-auto shrink-0 bg-gray-900 border-r border-gray-800 flex flex-col max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-[48] max-lg:motion-safe:duration-200 ${drawerOpen ? 'max-lg:motion-safe:transition-[translate]' : 'max-lg:motion-safe:transition-[translate,visibility] max-lg:-translate-x-full max-lg:invisible'}`}
      >
        <div className="px-4 py-4 border-b border-gray-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 border border-orange-600 text-orange-600 flex items-center justify-center">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <rect x="2" y="3" width="20" height="14" rx="0" />
                <path d="M8 21h8M12 17v4" strokeLinecap="round" />
              </svg>
            </div>
            <div className="min-w-0">
              <span className="aaris-display text-gray-100 text-sm block leading-none">Homelabrrr</span>
              <p className="flex items-center gap-1.5 mt-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-gray-500 truncate">
                <span className="aaris-led aaris-led--ok" />{user?.username}
              </p>
            </div>
          </div>
        </div>

        <nav ref={navRef} onClick={(e) => { if (e.target.closest('a')) setDrawerPath(null); }} className="flex-1 [@media(max-height:30rem)]:flex-none py-3 space-y-0.5 overflow-y-auto">
          {mainLinks.map((link) => link.workspace
            ? <RestoreWorkspace key={link.to} workspace={link.workspace} />
            : <NavItem key={link.to} link={link} />)}

          {/* Admin sections are derived from utils/navSections.js: a section is
              rendered exactly when it still holds a link this user may follow,
              so a section gate can no longer drift away from its links and
              swallow a page the user was granted. */}
          {sections.length > 0 && (
            <p className="px-3 pt-4 pb-1.5 font-mono text-[11px] text-gray-500 uppercase tracking-[0.18em]">Admin</p>
          )}
          {sections.map((section) => (section.links.length === 1
            // Nothing to fold away: a delegated user's only page stays one click away.
            ? <NavItem key={section.id} link={section.links[0]} />
            : (
              <NavSection
                key={section.id}
                section={section}
                open={openSection === section.id}
                current={sectionIdForPath(pathname) === section.id}
                onToggle={() => toggleSection(section.id)}
              />
            )))}
        </nav>

        <div className="py-2 border-t border-gray-800">
          <InstallApp className={`${navItem} w-full pl-3 py-1.5 text-left ${inactiveNav}`} icon={<Icon d={ICONS.install} />} />
          <a
            href="https://discord.gg/KMj63SbyfH"
            target="_blank"
            rel="noreferrer"
            title="Join the Discord for status updates — get notified about maintenance windows and breakdowns"
            className={`${navItem} pl-3 py-1.5 ${inactiveNav}`}
          >
            <DiscordIcon />
            <span className="flex-1">Discord / Status</span>
            <span aria-hidden="true" className="text-gray-600 group-hover:text-orange-500 transition-colors">↗</span>
          </a>
          <ChangelogPanel className={`${navItem} w-full pl-3 py-1.5 text-left ${inactiveNav}`} />
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 pointer-coarse:min-h-11 border-l-2 border-transparent font-mono text-[11px] pointer-coarse:text-xs uppercase tracking-[0.08em] text-gray-500 hover:text-red-400 hover:border-l-red-500 hover:bg-red-500/5 transition-colors"
          >
            <Icon d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            Logout
          </button>
        </div>
      </aside>

      {/* Main */}
      <main ref={mainRef} id="main" tabIndex={-1} className={`flex-1 min-h-0 min-w-0 overflow-y-auto outline-none ${drawerOpen ? 'max-lg:overflow-hidden' : ''}`}>
        {children}
      </main>
    </div>
  );
}

function RestoreWorkspace({ workspace, compact }) {
  const { name, restore, notice } = workspace;
  const label = 'Restore workspace ' + name;
  return (
    <button type="button" onClick={restore}
      aria-label={label} aria-description={notice || undefined} title={notice ? label + ' · ' + notice : label}
      className={'flex min-w-0 items-center gap-2 border-orange-500/50 bg-orange-500/10 text-left text-orange-300 hover:bg-orange-500/20 hover:text-white ' +
        (compact ? 'ml-auto h-9 pointer-coarse:h-11 border px-2' : 'w-full border-l-2 border-l-orange-500 px-3 py-2')}>
      <Icon d={ICONS.terminal} />
      <span className="min-w-0 flex-1">
        {!compact && <span className="block font-mono text-[11px] uppercase tracking-[0.08em]">Restore SSH</span>}
        <span className="block truncate text-xs font-medium text-gray-100">{name}</span>
        {!compact && notice && notice !== 'New output' && <span className="block text-xs text-red-300">{notice}</span>}
      </span>
      {notice && <span aria-hidden="true" className={'h-2 w-2 shrink-0 rounded-full ' + (notice === 'New output' ? 'bg-sky-400' : 'bg-red-400')} />}
      <Icon d="M5 19 19 5M7 5h12v12" />
    </button>
  );
}

function NavItem({ link, nested = false }) {
  return (
    <NavLink to={link.to} className={({ isActive }) => `${navItem} ${nested ? 'pl-7 py-1.5' : 'pl-3 py-2'} ${isActive ? activeNav : inactiveNav}`}>
      <Icon d={link.icon} /> {link.label}
    </NavLink>
  );
}

function NavSection({ section, open, current, onToggle }) {
  const ref = useRef(null);
  const listId = `nav-${section.id}`;
  // Opening a section near the bottom would otherwise unfold it out of view.
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  return (
    <div ref={ref}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={listId}
        className={`${navItem} w-full pl-3 py-2 text-left ${current && !open ? activeNav : inactiveNav}`}
      >
        <Icon d={section.icon} />
        <span className="flex-1">{section.label}</span>
        <svg aria-hidden="true" className={`w-3.5 h-3.5 shrink-0 text-gray-500 motion-safe:transition-transform ${open ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
      {open && <div id={listId} role="group" aria-label={section.label} className="pb-1.5">{section.links.map((link) => <NavItem key={link.to} link={link} nested />)}</div>}
    </div>
  );
}

function Icon({ d }) {
  return (
    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
  );
}

function DiscordIcon() {
  return (
    <svg className="w-4 h-4 shrink-0 text-gray-400 group-hover:text-orange-500 transition-colors" fill="currentColor" viewBox="0 0 24 24">
      <path d="M20.317 4.37a19.79 19.79 0 00-4.885-1.515.074.074 0 00-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 00-5.487 0 12.64 12.64 0 00-.617-1.25.077.077 0 00-.079-.037A19.736 19.736 0 003.677 4.37a.07.07 0 00-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 00.031.057 19.9 19.9 0 005.993 3.03.078.078 0 00.084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 00-.041-.106 13.107 13.107 0 01-1.872-.892.077.077 0 01-.008-.128 10.2 10.2 0 00.372-.292.074.074 0 01.077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 01.078.01c.12.098.246.198.373.292a.077.077 0 01-.006.127 12.299 12.299 0 01-1.873.892.077.077 0 00-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 00.084.028 19.839 19.839 0 006.002-3.03.077.077 0 00.032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 00-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}
