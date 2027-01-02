import { useState } from 'react';
import Field, { Checkbox, Input, Select, Textarea } from '../../../components/Field.jsx';
import { Tag } from '../../../components/Status.jsx';
import { Button, IconButton } from '../../../components/sections.jsx';

export function defaultParams(actionDef) {
  const p = {};
  for (const spec of (actionDef?.params || [])) {
    if (spec.default !== undefined) p[spec.name] = spec.default;
  }
  return p;
}

const isOn = (step) => step.enabled !== 0 && step.enabled !== false;

// A single "{{token}}" is kept as a template string (resolves to a list);
// otherwise split into an explicit list.
const parseList = (text) => (/^\s*\{\{[^}]+\}\}\s*$/.test(text) ? text : text.split(',').map((x) => x.trim()).filter(Boolean));
const writeList = (value) => (Array.isArray(value) ? value.join(', ') : (value ?? ''));
// Keeps what is typed as long as it means the same, or a comma at the end would vanish.
function ListInput({ value, onChange, ...props }) {
  const [text, setText] = useState(() => writeList(value));
  const same = JSON.stringify(parseList(text)) === JSON.stringify(value);
  return <Input mono {...props} value={same ? text : writeList(value)} onChange={(e) => { setText(e.target.value); onChange(parseList(e.target.value)); }} />;
}

// A single param field, typed from the catalog schema.
function ParamField({ spec, value, onChange, onFocus }) {
  const name = <span className="font-mono">{spec.name}</span>;
  if (spec.type === 'boolean') {
    return <Checkbox label={name} hint={spec.help} checked={value === undefined ? !!spec.default : !!value} onChange={(e) => onChange(e.target.checked)} />;
  }
  const label = <>{name}{spec.required && ' (required)'}</>;
  if (spec.type === 'select') {
    const shown = value ?? spec.default ?? '';
    // A placeholder in place of one of the choices, such as {{action}}, has to be seen to be kept.
    const options = [...(spec.options || [])];
    if (shown && !options.includes(shown)) options.unshift(shown);
    return <Field label={label} hint={spec.help}><Select mono value={shown} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o} value={o}>{o}</option>)}</Select></Field>;
  }
  if (spec.type === 'stringlist') {
    return <Field label={label} hint={spec.help || 'One or more, with commas between them.'}><ListInput value={value} onChange={onChange} onFocus={onFocus} /></Field>;
  }
  if (spec.type === 'json') {
    return (
      <Field label={label} hint={spec.help}>
        <Textarea mono rows={3} onFocus={onFocus} value={typeof value === 'string' ? value : JSON.stringify(value ?? '', null, 2)} onChange={(e) => onChange(e.target.value)} placeholder='{ "key": "value" }' className="resize-y" />
      </Field>
    );
  }
  return (
    <Field label={label} hint={spec.help}>
      <Input mono onFocus={onFocus} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={spec.default !== undefined ? String(spec.default) : ''} />
    </Field>
  );
}

/**
 * One step: what it does in a line, and everything about it once it is open.
 * The line can be dragged; the buttons do the same without a mouse.
 */
export default function StepCard({ step, index, count, actionDef, actions, open, onToggle, onChange, onMove, onRemove, drag, onFocusField }) {
  const title = step.label || actionDef?.label || step.action;
  const params = actionDef?.params || [];
  return (
    <div onDragOver={drag.over} onDrop={(e) => drag.drop(e, index)}>
      <div draggable={!open} onDragStart={(e) => drag.start(e, index)} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <span aria-hidden="true" title="Drag to another place" className={`-ml-1 select-none text-gray-500 pointer-coarse:hidden ${open ? 'invisible' : 'cursor-grab'}`}>⋮⋮</span>
        <div className="min-w-0 flex-1 basis-52">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-100">
            <span>{index + 1}. {title}</span>
            {!isOn(step) && <Tag>off</Tag>}
            {!!step.continue_on_error && <Tag>may fail</Tag>}
          </p>
          <p className="mt-0.5 break-words text-xs text-gray-400">
            {title !== actionDef?.label && actionDef?.label}
            {step.condition && <>{title !== actionDef?.label && ', '}only with <span className="font-mono">{step.condition}</span></>}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <IconButton id={`${step.uid}-up`} label="Move up" icon="M12 19V5m-6 6l6-6 6 6" onClick={() => onMove(index, -1)} disabled={index === 0} />
          <IconButton id={`${step.uid}-down`} label="Move down" icon="M12 5v14m6-6l-6 6-6-6" onClick={() => onMove(index, 1)} disabled={index === count - 1} />
          <Button size="small" onClick={onToggle} aria-expanded={open} aria-label={`${open ? 'Close' : 'Edit'} step ${index + 1}, ${title}`}>{open ? 'Close' : 'Edit'}</Button>
        </div>
      </div>

      {open && (
        <div className="space-y-4 border-t border-gray-800 bg-gray-950 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Step action" hint={actionDef?.description}>
              <Select value={step.action} onChange={(e) => {
                const next = actions.find((a) => a.action === e.target.value);
                onChange({ ...step, action: e.target.value, label: next?.label || '', params: defaultParams(next) });
              }}>
                {actions.map((a) => <option key={a.action} value={a.action}>{a.label}</option>)}
              </Select>
            </Field>
            <Field label="Step key" hint="Later steps use it to refer to what this one made.">
              <Input mono value={step.step_key || ''} onChange={(e) => onChange({ ...step, step_key: e.target.value })} />
            </Field>
          </div>

          <div className="grid gap-4 border-t border-gray-800 pt-4 sm:grid-cols-2">
            {params.map((spec) => (
              <div key={spec.name} className={`min-w-0 ${spec.type === 'json' || spec.type === 'stringlist' ? 'sm:col-span-2' : ''}`}>
                <ParamField spec={spec} value={step.params?.[spec.name]} onChange={(v) => onChange({ ...step, params: { ...step.params, [spec.name]: v } })} onFocus={() => onFocusField(step.uid, spec.name)} />
              </div>
            ))}
            {params.length === 0 && <p className="text-xs text-gray-400 sm:col-span-2">There is nothing to set for this action.</p>}
          </div>

          <div className="grid gap-4 border-t border-gray-800 pt-4 sm:grid-cols-2">
            <Field label="Run condition" hint="The step is left out when this is empty or false in the run. Without a condition it always runs.">
              <Input mono placeholder="always" value={step.condition || ''} onChange={(e) => onChange({ ...step, condition: e.target.value })} onFocus={() => onFocusField(step.uid, '__condition')} />
            </Field>
            <div className="space-y-3">
              <Checkbox label="Enabled" checked={isOn(step)} onChange={(e) => onChange({ ...step, enabled: e.target.checked })} />
              <Checkbox label="Go on if it fails" hint="Otherwise the run stops, and what it has made so far is removed again." checked={!!step.continue_on_error} onChange={(e) => onChange({ ...step, continue_on_error: e.target.checked ? 1 : 0 })} />
            </div>
          </div>
          <div className="flex justify-end border-t border-gray-800 pt-4"><Button size="small" kind="danger" onClick={() => onRemove(index)}>Remove step</Button></div>
        </div>
      )}
    </div>
  );
}
