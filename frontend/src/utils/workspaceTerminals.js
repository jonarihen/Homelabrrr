// Stable names belong to one login. Channel IDs and tmux $IDs only belong
// to this connection and must never be copied into a saved workspace.
export const MAIN = { id: 'main', kind: 'shell', title: 'Shell' };

export function restoreTabs(server) {
  if (!server) return { tabs: [MAIN], view: MAIN.id };
  let shells = 0;
  const tabs = server.tabs.map((tab, i) => {
    const id = 'saved' + i;
    if (tab.kind === 'tmux') return { id, kind: 'tmux', title: tab.name };
    shells += 1;
    return shells === 1 ? MAIN : { id, kind: 'shell', title: 'Shell ' + shells };
  });
  const view = tabs[server.selected].id;
  // The SSH bridge opens one main shell on every connection.
  if (!shells) tabs.unshift(MAIN);
  return { tabs, view };
}

export function terminalLayout(tabs, view, identity) {
  return {
    identity,
    selected: Math.max(0, tabs.findIndex((tab) => tab.id === view)),
    tabs: tabs.map((tab) => tab.kind === 'tmux' ? { kind: 'tmux', name: tab.title } : { kind: 'shell' }),
  };
}

export function resolveSessions(tabs, sessions, mouse) {
  return tabs.map((tab) => {
    if (tab.kind !== 'tmux') return tab;
    const matches = sessions.filter((s) => s.name === tab.title);
    return { ...tab, session: matches.length === 1 ? matches[0].id : null, mouse: tab.mouse ?? mouse };
  });
}
