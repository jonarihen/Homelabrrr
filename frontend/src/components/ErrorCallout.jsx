import { useAuth } from '../contexts/AuthContext.jsx';
import { normalizeApiError, errorHrefLabel } from '../utils/apiError.js';
import Callout from './Callout.jsx';
import AskButton from './requests/AskButton.jsx';
import { Button } from './sections.jsx';

/**
 * The one place a failure is rendered.
 *
 * Pass it whatever you have — the axios error, the response body, or the plain
 * string a component already keeps in state. Endpoints that return the
 * translated payload (backend/src/utils/upstreamError.js) render as
 * title + detail + a button to the page that fixes it; everything else renders
 * exactly the single line it rendered before, so call sites can be converted
 * one at a time.
 *
 *   <ErrorCallout error={err} fallback="Failed to load VMs" />
 *
 * When the person has reached one of their own limits, it offers to ask for the
 * limits it would take (`needs`, from the backend's utils/quota.ts).
 */
export default function ErrorCallout({ error, fallback, className = '' }) {
  const { user } = useAuth();
  if (!error) return null;
  const { title, detail, action, href, needs } = normalizeApiError(error, fallback);
  const ownLimit = needs && needs.userId === user?.id;

  return (
    <Callout tone="danger" role="alert" className={className} title={ownLimit ? 'You have reached your limit' : title} actions={(ownLimit || href) && <>
      {ownLimit && <AskButton kind="quota" wanted={needs}>Ask for a higher limit</AskButton>}
      {href && (href.startsWith('/') ? <Button size="small" to={href}>Go to {errorHrefLabel(href)}</Button> : <Button size="small" href={href} target="_blank" rel="noreferrer">Open reference</Button>)}
    </>}>
      {ownLimit && <p>{title}</p>}
      {detail && <p>{detail}</p>}
      {action && <p>{action}</p>}
    </Callout>
  );
}
