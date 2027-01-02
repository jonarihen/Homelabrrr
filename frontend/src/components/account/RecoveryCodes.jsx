import { useToast } from '../../contexts/FeedbackContext.jsx';
import Callout from '../Callout.jsx';
import { Button } from '../sections.jsx';

/** New recovery codes. They are shown once, so they stay until somebody says that they are saved. */
export default function RecoveryCodes({ codes, onSaved }) {
  const toast = useToast();
  const copy = async () => {
    try { await navigator.clipboard.writeText(codes.join('\n')); toast.success('The codes are copied.'); }
    catch { toast.error('The browser did not allow copying. Select the codes and copy them by hand.'); }
  };
  return (
    <Callout tone="warning" role="status" title="Save your recovery codes now. They are not shown again." actions={<><Button onClick={copy}>Copy all</Button><Button kind="primary" onClick={onSaved}>I have saved them</Button></>}>
      <p>Each lets you in once if you lose your device.</p>
      <p className="mt-2 max-w-md select-all columns-2 whitespace-pre-line font-mono text-gray-100">{codes.join('\n')}</p>
    </Callout>
  );
}
