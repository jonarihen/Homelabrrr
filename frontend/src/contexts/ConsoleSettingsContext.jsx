import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import api from '../api.js';
import { useAuth } from './AuthContext.jsx';
import { CONSOLE_DEFAULTS, withDefaults } from '../utils/consoleSettings.js';

const ConsoleSettingsContext = createContext(null);
const SAVE_DELAY_MS = 500;

// The user's personal console settings, shared by every open terminal so a
// change shows at once. Loaded the first time something needs them.
export function ConsoleSettingsProvider({ children }) {
  const { user } = useAuth();
  // Kept with the account they belong to, so another one never sees them.
  const [state, setState] = useState({ owner: null, settings: CONSOLE_DEFAULTS });
  const [saveState, setSaveState] = useState(''); // '' | 'saving' | 'saved' | 'error'
  const requested = useRef(null);
  const timer = useRef(null);
  const userId = user?.id ?? null;
  const loaded = userId !== null && state.owner === userId;
  const settings = loaded ? state.settings : CONSOLE_DEFAULTS;
  const latest = useRef(settings);
  latest.current = settings;

  const apply = useCallback((next) => {
    latest.current = next;
    setState({ owner: userId, settings: next });
  }, [userId]);

  // Forget the request when the account changes. This has to be the cleanup:
  // a console that appears together with the account has already asked for its
  // settings by the time an effect here would run.
  useEffect(() => () => {
    clearTimeout(timer.current);
    requested.current = null;
    setSaveState('');
  }, [userId]);

  const load = useCallback(() => {
    if (userId === null || requested.current === userId) return;
    requested.current = userId;
    api.get('/preferences/console')
      .then((r) => { if (requested.current === userId) apply(withDefaults(r.data)); })
      // The console works with the defaults; saving still reports its own errors.
      .catch(() => { if (requested.current === userId) apply(CONSOLE_DEFAULTS); });
  }, [userId, apply]);

  const update = useCallback((changes) => {
    apply({ ...latest.current, ...changes });
    setSaveState('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const sent = latest.current;
      api.put('/preferences/console', sent)
        .then((r) => {
          // The server may have corrected a value; keep newer changes, though.
          if (latest.current !== sent) return;
          setSaveState('saved');
          apply(withDefaults(r.data));
        })
        .catch(() => setSaveState('error'));
    }, SAVE_DELAY_MS);
  }, [apply]);

  const value = useMemo(() => ({ settings, loaded, saveState, load, update }), [settings, loaded, saveState, load, update]);
  return <ConsoleSettingsContext.Provider value={value}>{children}</ConsoleSettingsContext.Provider>;
}

export function useConsoleSettings() {
  const context = useContext(ConsoleSettingsContext);
  if (!context) throw new Error('useConsoleSettings must be used within a ConsoleSettingsProvider');
  const { load } = context;
  useEffect(() => { load(); }, [load]);
  return context;
}
