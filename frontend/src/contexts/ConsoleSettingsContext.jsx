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
  const [state, setState] = useState({ settings: CONSOLE_DEFAULTS, loaded: false });
  const [saveState, setSaveState] = useState(''); // '' | 'saving' | 'saved' | 'error'
  const requested = useRef(null);
  const timer = useRef(null);
  const latest = useRef(CONSOLE_DEFAULTS);
  const userId = user?.id ?? null;

  const apply = useCallback((settings) => {
    latest.current = settings;
    setState({ settings, loaded: true });
  }, []);

  // Another account's settings must not linger after a switch.
  useEffect(() => {
    requested.current = null;
    latest.current = CONSOLE_DEFAULTS;
    setState({ settings: CONSOLE_DEFAULTS, loaded: false });
    setSaveState('');
    return () => clearTimeout(timer.current);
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
          setSaveState('saved');
          // The server may have corrected a value; keep newer changes, though.
          if (latest.current === sent) apply(withDefaults(r.data));
        })
        .catch(() => setSaveState('error'));
    }, SAVE_DELAY_MS);
  }, [apply]);

  const value = useMemo(() => ({ ...state, saveState, load, update }), [state, saveState, load, update]);
  return <ConsoleSettingsContext.Provider value={value}>{children}</ConsoleSettingsContext.Provider>;
}

export function useConsoleSettings() {
  const context = useContext(ConsoleSettingsContext);
  if (!context) throw new Error('useConsoleSettings must be used within a ConsoleSettingsProvider');
  const { load } = context;
  useEffect(() => { load(); }, [load]);
  return context;
}
