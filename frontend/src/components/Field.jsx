import { Children, cloneElement, createContext, isValidElement, useContext, useId } from 'react';
import { buttonLook } from './sections.jsx';

const Labelled = createContext(null);
const RAW = new Set(['input', 'select', 'textarea']);

/**
 * A label above, a hint below and an error under it, tied to the control inside
 * for screen readers. The control is one of those here; a plain <input> that is
 * a direct child works too.
 */
export default function Field({ label, hint, error, optional = false, className = '', children }) {
  const auto = useId();
  let own; // the id a plain control has or gets
  const kids = Children.map(children, (child) => {
    if (own || !isValidElement(child)) return child;
    if (!RAW.has(child.type)) { if (child.props.id && CONTROLS.has(child.type)) own = child.props.id; return child; }
    own = child.props.id ?? auto;
    return cloneElement(child, { id: own, ...described(auto, hint, error, child.props) });
  });
  const id = own ?? auto;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-xs text-gray-400">{label}{optional && <span className="text-gray-500"> (optional)</span>}</label>
      <Labelled value={{ id, ...described(auto, hint, error) }}>{kids}</Labelled>
      {hint && <p id={`${auto}-hint`} className="mt-1.5 text-xs text-gray-400">{hint}</p>}
      {error && <p id={`${auto}-error`} role="alert" className="mt-1.5 text-xs text-red-400">{error}</p>}
    </div>
  );
}

function described(id, hint, error, props = {}) {
  const by = [props['aria-describedby'], hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return { ...(by && { 'aria-describedby': by }), ...(error && { 'aria-invalid': true }) };
}

// `mono` for what the machine reads: addresses, commands, keys.
function control(Tag) {
  return function Control({ mono = false, className = '', ...props }) {
    return <Tag {...useContext(Labelled)} {...props} className={`input ${mono ? 'font-mono' : ''} ${className}`} />;
  };
}
export const Input = control('input');
export const Select = control('select');
export const Textarea = control('textarea');
const CONTROLS = new Set([Input, Select, Textarea]);

/** A box to tick that waits for Save. `label` stands beside it; in a list, an `aria-label` names it instead. */
export function Checkbox({ label, hint, className = '', ...props }) {
  return (
    <label className={`flex items-start gap-2.5 text-sm text-gray-100 ${props.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} pointer-coarse:min-h-11 pointer-coarse:items-center ${className}`}>
      <input type="checkbox" {...props} className="check mt-0.5 pointer-coarse:mt-0" />
      {label && <span className="min-w-0">{label}{hint && <span className="mt-0.5 block text-xs text-gray-400">{hint}</span>}</span>}
    </label>
  );
}

/** One of several. Put them in a <fieldset>, or a group with a label. */
export function Radio({ label, hint, className = '', ...props }) {
  return (
    <label className={`flex items-start gap-2.5 text-sm text-gray-100 ${props.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} pointer-coarse:min-h-11 pointer-coarse:items-center ${className}`}>
      <input type="radio" {...props} className="check mt-0.5 rounded-full! pointer-coarse:mt-0" />
      <span className="min-w-0">{label}{hint && <span className="mt-0.5 block text-xs text-gray-400">{hint}</span>}</span>
    </label>
  );
}

/** On or off, at once. Without a label beside it, give it an `aria-label`. */
export function Switch({ label, className = '', ...props }) {
  const knob = <input type="checkbox" role="switch" {...props} className="switch" />;
  if (!label) return knob;
  return <label className={`inline-flex items-center gap-2.5 text-sm text-gray-100 ${props.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} pointer-coarse:min-h-11 ${className}`}>{knob}{label}</label>;
}

/** Fields that belong together in a long form, under a title of their own. `actions` stand at its right. */
export function FieldGroup({ title, about, actions, children }) {
  return (
    <fieldset className="min-w-0">
      <legend className="float-left mb-3 max-w-full text-sm font-medium text-gray-100">{title}{about && <span className="mt-0.5 block text-xs font-normal text-gray-400">{about}</span>}</legend>
      {actions && <div className="float-right mb-3 flex flex-wrap items-center gap-2">{actions}</div>}
      <div className="clear-both space-y-3">{children}</div>
    </fieldset>
  );
}

/** A button to choose files with: `onFiles` gets a list. The field is hidden from view only, so Tab finds it. */
export function FileButton({ children = 'Choose a file', onFiles, size = 'small', className = '', ...props }) {
  const look = buttonLook({ size, className: `relative cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-orange-600 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 ${className}` });
  // Emptied again, or choosing the same file a second time would do nothing.
  const change = (event) => { const files = [...event.target.files]; event.target.value = ''; if (files.length) onFiles(files); };
  return <label className={look}>{children}<input type="file" {...props} onChange={change} className="sr-only" /></label>;
}
