import { useEffect, useEffectEvent, useRef } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

/**
 * For a link to one row of a list, such as /admin/vlans?network=12. Spread the result
 * on every row, `{...linked(row.id)}`: the one that was asked for is marked and
 * scrolled to as soon as it is there. `reveal` is called for each link that is
 * followed, to undo filters of the page that could hide the row.
 */
export default function useLinkedRow(param, reveal) {
  const asked = useSearchParams()[0].get(param);
  const { key } = useLocation();
  const shown = useRef(null);
  const onAsked = useEffectEvent(() => reveal?.());
  useEffect(() => { if (asked !== null) onAsked(); }, [asked, key]);
  return (id) => (asked === null || String(id) !== asked ? {} : {
    'data-linked': '',
    ref: (row) => {
      if (!row || row.hidden || shown.current === key) return;
      shown.current = key;
      row.scrollIntoView({ block: 'center' });
    },
  });
}
