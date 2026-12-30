import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import api from '../api.js';
import { useAuth } from './AuthContext.jsx';
import { CONSOLE_DEFAULTS, TOUCH_FONT_SIZE, withDefaults } from '../utils/consoleSettings.js';
import { useTouch } from '../utils/touchDevice.js';

const ConsoleSettingsContext = createContext(null);
const SAVE_DELAY_MS = 500;

const TOUCH_SIZE_KEY = 'homelabrrr.console.touchFontSize';
function readTouchSize() {
  let size = 0;
  try { size = Number(localStorage.getItem(TOUCH_SIZE_KEY)); } catch { /* storage blocked */ }
  return size >= TOUCH_FONT_SIZE.min && size <= TOUCH_FONT_SIZE.max ? size : TOUCH_FONT_SIZE.fallback;
}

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
  const saved = loaded ? state.settings : CONSOLE_DEFAULTS;
  const latest = useRef(saved);
  latest.current = saved;
  // The text size of a touch screen stays on that device.
  const touch = useTouch();
  const [touchSize, setTouchSize] = useState(readTouchSize);
  const settings = useMemo(() => (touch ? { ...saved, fontSize: touchSize } : saved), [touch, saved, touchSize]);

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

  const update = useCallback(({ ...changes }) => {
    if (touch && 'fontSize' in changes) {
      const size = changes.fontSize;
      delete changes.fontSize;
      setTouchSize(size);
      try { localStorage.setItem(TOUCH_SIZE_KEY, String(size)); } catch { /* storage blocked */ }
      if (!Object.keys(changes).length) return;
    }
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
  }, [apply, touch]);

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
