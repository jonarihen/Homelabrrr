// Stable names belong to one login. Channel IDs and tmux $IDs only belong
// to this connection and must never be copied into a saved workspace.
export const MAIN = { id: 'main', kind: 'shell', title: 'Shell' };

// The switcher and shortcuts reflect the actual tabs, even after the login shell exits.
export function savedTabs(server) {
  const numbers = new Set(server.tabs.filter((t) => t.kind === 'shell').map((t) => t.number));
  let next = 1;
  return server.tabs.map((tab, i) => {
    const id = 'saved' + i;
    if (tab.kind === 'tmux') return { id, kind: 'tmux', title: tab.name };
    // Older layouts stored all shells without a number.
    while (numbers.has(next)) next += 1;
    const number = tab.number ?? next++;
    return number === 1 ? MAIN : { id, kind: 'shell', number, title: 'Shell ' + number };
  });
}

// `renewed`: the shells somebody had open here before. They ended with that
// page, and what opens in their place is a new one.
export function restoreTabs(server) {
  if (!server) return { tabs: [MAIN], view: MAIN.id, renewed: [] };
  const tabs = savedTabs(server);
  const view = tabs[server.selected].id;
  const renewed = server.identity ? tabs.filter((tab) => tab.kind === 'shell').map((tab) => tab.id) : [];
  // The SSH bridge opens one main shell on every connection.
  if (!tabs.includes(MAIN)) tabs.unshift(MAIN);
  return { tabs, view, renewed };
}

export function terminalLayout(tabs, view, identity) {
  return {
    identity,
    selected: Math.max(0, tabs.findIndex((tab) => tab.id === view)),
    tabs: tabs.map((tab) => tab.kind === 'tmux' ? { kind: 'tmux', name: tab.title }
      : { kind: 'shell', ...(tab.number && { number: tab.number }) }),
  };
}

export function resolveSessions(tabs, sessions, mouse) {
  return tabs.map((tab) => {
    if (tab.kind !== 'tmux') return tab;
    const matches = sessions.filter((s) => s.name === tab.title);
    return { ...tab, session: matches.length === 1 ? matches[0].id : null, mouse: tab.mouse ?? mouse };
  });
}
