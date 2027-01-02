import { useState } from 'react';
import { useToast } from '../contexts/FeedbackContext.jsx';
import { Button } from './sections.jsx';

/** A line to take somewhere else, such as a command, with a button that copies it. */
export default function CopyLine({ text, label = 'Copy' }) {
  const toast = useToast();
  const [copied, setCopied] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
    } catch { toast.error('The browser did not allow copying. Select the text and copy it by hand.'); }
  };
  return (
    <div className="flex flex-wrap items-start gap-2">
      <code className="min-w-0 flex-1 basis-52 select-all break-all border border-gray-700 bg-gray-950 p-2 font-mono text-xs text-gray-100">{text}</code>
      <Button onClick={copy} aria-live="polite">{copied === text ? 'Copied' : label}</Button>
    </div>
  );
}
