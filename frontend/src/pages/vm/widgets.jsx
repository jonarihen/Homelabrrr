import { useId } from 'react';

export function InputField({ label, value, onChange, placeholder, type = 'text', ...rest }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs text-gray-400">{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="input"
        {...rest}
      />
    </div>
  );
}
