import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { Button } from '../sections.jsx';
import RequestModal from './RequestModal.jsx';

/**
 * The way on where something needs an administrator. Takes what RequestModal takes.
 * Administrators do not see it: they can change it themselves.
 */
export default function AskButton({ children = 'Ask for it', buttonKind, ...request }) {
  const { user } = useAuth();
  const [asking, setAsking] = useState(false);
  if (!user || user.isAdmin) return null;
  return <>
    <Button kind={buttonKind} onClick={() => setAsking(true)}>{children}</Button>
    {asking && createPortal(<RequestModal {...request} onClose={() => setAsking(false)} />, document.body)}
  </>;
}
