// Installing the portal as an app on the home screen.

/** Which instructions fit this browser. Firefox has no install prompt a page could show. */
export function installGuide(userAgent) {
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'ios';
  if (/Android/.test(userAgent)) return /Firefox\//.test(userAgent) ? 'firefox' : 'chrome';
  return 'other';
}

export const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

let offer = null; // Chrome's install prompt, kept for when somebody asks for it
/** Shows the browser's own prompt if there is one. False when only the menu can do it. */
export async function promptInstall() {
  if (!offer) return false;
  const prompt = offer;
  offer = null; // it works once
  await prompt.prompt();
  return true;
}

// The files of a build go away with the next deployment. An app can stay open for
// weeks, and then fail to load a part it had not needed before; loading the page
// again gets the new version. Not while a terminal is open, and not in circles.
const RELOAD_KEY = 'homelabrrr.reloadedAt';
function reloadForNewVersion(event) {
  if (document.querySelector('.xterm')) return;
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOAD_KEY)) < 60_000) return;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { return; /* without a memory it could go in circles */ }
  event.preventDefault();
  window.location.reload();
}

export function setUpApp() {
  window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); offer = event; });
  window.addEventListener('vite:preloadError', reloadForNewVersion);
  // Only in a build: it would get between the dev server and its reloads.
  if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => { /* the portal works without */ });
}
