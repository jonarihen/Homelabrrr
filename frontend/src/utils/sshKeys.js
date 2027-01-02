import { isUsableKey } from './cloudInitCredentials.js';

/** The key the console would sign in with on a first visit, so the one a new VM should get. */
export function firstChoice(keys, defaultKeyId) {
  const usable = keys.filter(isUsableKey);
  return usable.find((key) => key.id === defaultKeyId) || usable[0];
}

/** One line for a shell on the VM that lets this key in. */
export function allowKeyCommand(publicKey) {
  const key = String(publicKey || '').trim().split('\n')[0].replaceAll("'", '');
  // An empty line first: the last one in the file may have no end of its own.
  return `umask 077; mkdir -p ~/.ssh; (echo; echo '${key}') >> ~/.ssh/authorized_keys`;
}

/** Hand the browser a file with this text. */
export function saveText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}
