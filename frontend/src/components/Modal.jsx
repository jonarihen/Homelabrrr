import { useId, useLayoutEffect, useRef, useState } from 'react';
import { activateModal, isTopModal, refreshModalFocus } from '../utils/modalFocus.js';
import { IconButton } from './sections.jsx';

const SIZES = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl', full: 'max-w-7xl' };

/**
 * A dialog; on a phone a sheet from the bottom. With `actions` the content gets its
 * padding, and the buttons a row of their own at the end that stays in view, the
 * primary one last. With `onSubmit` it is a form, so Enter works. `tabs` stand under
 * the title, and the dialog keeps its height while they are changed.
 *
 * While `busy`, or while a promise from `onSubmit` is pending, it cannot be closed: how it
 * ended has to be seen. A click beside it closes it only until something has been typed.
 *
 *   <Modal title="Grow scsi0" onClose={onClose} onSubmit={save}
 *     actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary">Grow</Button></>}>
 */
export default function Modal({ title, onClose, children, size = 'md', tabs, actions, busy = false, onSubmit }) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const contentRef = useRef(null);
  const triggerRef = useRef(document.activeElement);
  const startRef = useRef(null); // what has autoFocus, which has it by now
  const [pending, setPending] = useState(false);
  const working = pending || busy;
  const beside = useRef({ typed: false, pressed: false });
  const close = () => { if (!working) onClose(); };
  const closeRef = useRef(close);

  useLayoutEffect(() => { closeRef.current = close; });

  useLayoutEffect(() => {
    if (dialogRef.current.contains(document.activeElement)) startRef.current = document.activeElement;
    return activateModal({
      dialog: dialogRef.current,
      content: contentRef.current,
      trigger: triggerRef.current,
      start: startRef.current,
      onClose: () => closeRef.current(),
    });
  }, []);

  // The content is another element once a form has become a message, or the other way round.
  useLayoutEffect(() => { refreshModalFocus(dialogRef.current, contentRef.current); });

  const Body = onSubmit ? 'form' : 'div';
  const submit = onSubmit && {
    noValidate: false,
    onSubmit: (event) => {
      event.preventDefault();
      if (working) return;
      const result = onSubmit(event);
      if (typeof result?.then !== 'function') return;
      setPending(true);
      const done = () => setPending(false);
      result.then(done, done);
    },
    // Enter in a search field looks for something. It must not answer the dialog.
    onKeyDown: (event) => { if (event.key === 'Enter' && event.target.type === 'search') event.preventDefault(); },
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 max-sm:items-end max-sm:p-0"
      // Selecting text in a field can end beside the dialog. That is no click beside it.
      onPointerDown={(e) => { beside.current.pressed = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && beside.current.pressed && !beside.current.typed && isTopModal(dialogRef.current)) close(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onInput={(e) => { if (e.target.type !== 'search' && e.target.role !== 'combobox') beside.current.typed = true; }}
        className={`flex max-h-[90dvh] w-full flex-col border border-gray-700 bg-gray-900 outline-none max-sm:max-w-none max-sm:border-x-0 max-sm:border-b-0 ${tabs ? 'h-[44rem]' : ''} ${SIZES[size]}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-gray-800 py-2.5 pl-5 pr-2.5">
          <h2 id={titleId} className="min-w-0 break-words text-[15px] font-semibold text-gray-100">{title}</h2>
          <IconButton label="Close" icon="M6 18L18 6M6 6l12 12" onClick={close} disabled={working} />
        </div>
        {tabs && <div className="shrink-0 border-b border-gray-800 px-5">{tabs}</div>}
        <Body {...submit} ref={contentRef} className="flex min-h-0 flex-1 flex-col">
          <div className={`min-h-0 flex-1 overflow-y-auto ${actions ? 'space-y-4 p-5' : ''}`}>
            {children}
          </div>
          {actions && <fieldset role="presentation" disabled={working} className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-gray-800 px-5 py-3">{actions}</fieldset>}
        </Body>
      </div>
    </div>
  );
}
