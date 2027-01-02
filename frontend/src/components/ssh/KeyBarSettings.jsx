import { useState } from 'react';
import { DEFAULT_KEYS, isFixedKey, keyBar, placeKey, saveKeys, useKeys } from '../../utils/keyBar.js';
import { Button } from '../sections.jsx';
import { KeyFace } from './KeyBar.jsx';

const face = 'flex h-11 min-w-0 items-center justify-center border font-mono text-[13px]';

/** Which keys are on the key bar, and where. First the place, then the key for it. */
export default function KeyBarSettings() {
  const ids = useKeys();
  const { bar, rest } = keyBar(ids);
  const [place, setPlace] = useState(null);
  const put = (id) => { saveKeys(placeKey(ids, place, id)); setPlace(null); };
  const fixed = place !== null && isFixedKey(ids[place]);
  return (
    <div className="space-y-3 py-2">
      <p className="text-xs text-gray-400">
        {place === null ? 'Tap a place on the bar, then the key you want there. Two places on the bar trade keys. Only on this device.'
          : fixed ? `“${bar[place].name}” has to stay on the bar. Tap another place to trade with it.`
            : `Now tap the key that replaces “${bar[place].name}”, or another place to trade with it.`}
      </p>
      <div role="group" aria-label="Key bar" className="grid grid-cols-8 gap-px">
        {bar.map((key, i) => (
          <button key={key.id} type="button" aria-pressed={place === i} aria-label={`Place ${i + 1}, ${key.name}`}
            onClick={() => (place === null ? setPlace(i) : place === i ? setPlace(null) : put(key.id))}
            className={`${face} ${place === i ? 'border-orange-600 bg-orange-500/20 text-orange-300' : 'border-gray-700 text-gray-200'}`}>
            <KeyFace icon={key.icon} label={key.label} />
          </button>
        ))}
      </div>
      {place !== null && !fixed && (
        <div role="group" aria-label="Other keys" className="grid max-h-60 grid-cols-6 gap-px overflow-y-auto">
          {rest.map((key) => (
            <button key={key.id} type="button" aria-label={key.name} onClick={() => put(key.id)} className={`${face} border-gray-800 bg-gray-800 text-gray-200 active:bg-gray-700`}>
              <KeyFace icon={key.icon} label={key.label} />
            </button>
          ))}
        </div>
      )}
      <Button disabled={ids === DEFAULT_KEYS} onClick={() => { setPlace(null); saveKeys(DEFAULT_KEYS); }}>Reset the key bar</Button>
    </div>
  );
}
