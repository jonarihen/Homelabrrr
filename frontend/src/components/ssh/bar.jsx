// The controls in the bars over a terminal, the files of a VM and its screen. The
// look is that of `quiet` in sections.jsx; the sizes are their own, because every
// line of a bar is one line less of the terminal: 28 px, and 44 px on a phone.
const LOOK = 'inline-flex shrink-0 items-center justify-center transition-colors hover:bg-gray-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent aria-pressed:bg-gray-700 aria-pressed:text-gray-100 aria-expanded:bg-gray-700 aria-expanded:text-gray-100';
const PHONE = 'h-11 w-11 text-gray-300 active:bg-gray-800';

/** For what opens a menu. */
export const barLook = `h-7 gap-1.5 whitespace-nowrap px-2 text-[13px] text-gray-400 ${LOOK}`;

export function BarButton({ className = '', ...props }) {
  return <button type="button" {...props} className={`${barLook} ${className}`} />;
}

/** An icon only; `label` says what it does, also as a tooltip. */
export function BarIcon({ label, icon, phone = false, className = '', ...props }) {
  return (
    <button type="button" aria-label={label} title={label} {...props} className={`${LOOK} ${phone ? PHONE : 'h-7 w-7 text-gray-400'} ${className}`}>
      <svg aria-hidden="true" className={phone ? 'h-5 w-5' : 'h-4 w-4'} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d={icon} /></svg>
    </button>
  );
}

const BACK = 'M15 19l-7-7 7-7';

/** The way back and the name of the VM, at the start of a console that is a page of its own. */
export function BarTitle({ phone, name, detail, onBack }) {
  return (
    <div className={phone ? 'flex h-11 max-w-[45vw] shrink-0 items-center border-r border-gray-800 pr-3' : 'mr-2 flex min-w-0 shrink-0 items-center gap-2 border-r border-gray-800 pr-3'}>
      <BarIcon label="Back" icon={BACK} phone={phone} onClick={onBack} className={phone ? 'w-10' : ''} />
      <span className={`truncate font-medium text-gray-100 ${phone ? 'text-[13px]' : 'max-w-[10rem] text-sm sm:max-w-xs'}`}>{name}</span>
      {!phone && <span className="hidden font-mono text-xs text-gray-400 md:inline">{detail}</span>}
    </div>
  );
}
