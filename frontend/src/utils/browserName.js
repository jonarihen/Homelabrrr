// "Firefox on Android", from what a browser says about itself. Enough to tell one's
// own devices apart; the full text belongs in a title.
const first = (list, text) => list.find(([pattern]) => pattern.test(text))?.[1];

// The order matters: nearly all of them also call themselves Chrome, Safari and Mozilla.
const BROWSERS = [[/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser/, 'Samsung Internet'], [/Firefox\/|FxiOS/, 'Firefox'], [/Chrome\/|CriOS/, 'Chrome'], [/Safari\//, 'Safari'], [/curl\//, 'curl']];
const SYSTEMS = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X|Macintosh/, 'Mac'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']];

export function browserName(userAgent) {
  const text = String(userAgent || '');
  const browser = first(BROWSERS, text);
  const system = first(SYSTEMS, text);
  if (!browser && !system) return 'Unknown browser';
  return [browser || 'A browser', system].filter(Boolean).join(' on ');
}
