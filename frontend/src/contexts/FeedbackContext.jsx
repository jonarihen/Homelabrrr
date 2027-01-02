import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { IconButton } from '../components/sections.jsx';
import { confirmOptions, toastReducer, toastTimeout } from '../utils/feedback.js';

const ToastContext = createContext(null);
const ConfirmContext = createContext(null);

const toastStyles = {
  error: 'border-l-red-500',
  success: 'border-l-green-500',
  info: 'border-l-gray-500',
};

function Toast({ toast, dispatch }) {
  const { id, kind, message } = toast;
  useEffect(() => {
    const ms = toastTimeout(kind);
    if (ms == null) return undefined;
    const timer = setTimeout(() => dispatch({ type: 'dismiss', id }), ms);
    return () => clearTimeout(timer);
  }, [id, kind, dispatch]);
  return (
    <div className={`pointer-events-auto flex items-start gap-2 border border-l-2 border-gray-700 bg-gray-800 py-1.5 pl-4 pr-1.5 ${toastStyles[kind] || toastStyles.info}`}>
      <p className="min-w-0 flex-1 whitespace-pre-line break-words py-2 text-sm text-gray-100">{message}</p>
      <IconButton label="Dismiss" icon="M6 18L18 6M6 6l12 12" onClick={() => dispatch({ type: 'dismiss', id })} />
    </div>
  );
}

// Provides useToast() and useConfirm(); mounted once in App.jsx.
export function FeedbackProvider({ children, resetKey }) {
  const [toasts, dispatch] = useReducer(toastReducer, []);
  const nextId = useRef(0);

  const toast = useMemo(() => {
    const add = (kind) => (message) => dispatch({ type: 'add', toast: { id: ++nextId.current, kind, message: String(message) } });
    return { error: add('error'), success: add('success'), info: add('info') };
  }, []);

  // Requests queue so overlapping confirms are answered one at a time.
  const [queue, setQueue] = useState([]);
  const confirm = useCallback((arg) => new Promise((resolve) => {
    setQueue((q) => [...q, { ...confirmOptions(arg), id: ++nextId.current, resolve }]);
  }), []);
  const current = queue[0];
  // Idempotent per request: a double-click must not also drop the next queued confirm.
  const settled = useRef(new Set());
  const settle = (result) => {
    if (settled.current.has(current.id)) return;
    settled.current.add(current.id);
    current.resolve(result);
    setQueue((q) => q.filter((r) => r.id !== current.id));
  };

  // Persistent toasts and pending confirms must not leak to the next user.
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const firstKey = useRef(resetKey);
  useEffect(() => {
    if (firstKey.current === resetKey) return;
    firstKey.current = resetKey;
    dispatch({ type: 'clear' });
    queueRef.current.forEach((r) => { settled.current.add(r.id); r.resolve(false); });
    setQueue([]);
  }, [resetKey]);

  return (
    <ToastContext.Provider value={toast}>
      <ConfirmContext.Provider value={confirm}>
        {children}
        {current && (
          <ConfirmDialog
            key={current.id}
            title={current.title}
            message={current.message}
            confirmLabel={current.confirmLabel}
            cancelLabel={current.cancelLabel}
            danger={current.danger}
            onConfirm={() => settle(true)}
            onCancel={() => settle(false)}
          />
        )}
        <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
          {toasts.map((t) => <Toast key={t.id} toast={t} dispatch={dispatch} />)}
        </div>
      </ConfirmContext.Provider>
    </ToastContext.Provider>
  );
}

// toast.error(msg) persists until dismissed; toast.success / toast.info auto-dismiss.
export function useToast() {
  return useContext(ToastContext);
}

// `if (!(await confirm('Apply this?'))) return;` or confirm({ title, message, confirmLabel, danger }).
export function useConfirm() {
  return useContext(ConfirmContext);
}
