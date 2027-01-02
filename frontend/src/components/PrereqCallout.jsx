import Callout from './Callout.jsx';
import AskButton from './requests/AskButton.jsx';
import { Button } from './sections.jsx';

/**
 * Something is missing before this can work: what, why, and exactly one action.
 *
 * The rule it exists to enforce: an empty state must always say what to do next
 * AND who can do it. When the viewer cannot fix it themselves, pass `ask`, so
 * that they can request it — "no items found" is never an acceptable empty state.
 *
 * @param {string}  title       Headline, e.g. "No cloud images available".
 * @param {string}  detail      One line explaining the consequence / the fix.
 * @param {string}  [to]        Router path for the action button.
 * @param {func}    [onAction]  Click handler for the action button (used when
 *                              the fix is on the current page).
 * @param {string}  [actionLabel]
 * @param {object}  [ask]       What to request (see RequestModal) when `to`/`onAction`
 *                              are absent, with its `label`.
 */
export default function PrereqCallout({ title, detail, to, onAction, actionLabel = 'Fix this', ask }) {
  const action = to ? <Button to={to}>{actionLabel}</Button>
    : onAction ? <Button onClick={onAction}>{actionLabel}</Button>
      : ask && <AskButton {...ask}>{ask.label}</AskButton>;
  return <Callout tone="warning" title={title} actions={action}>{detail}</Callout>;
}
