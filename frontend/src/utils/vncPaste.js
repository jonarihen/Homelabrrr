// Clipboard → VNC "paste" support.
//
// The VNC console has no clipboard channel into the guest: QEMU's VNC
// ClientCutText only reaches the guest clipboard when the VM runs
// spice-vdagent with the `clipboard=vnc` display option, which our guests
// generally don't. So "paste" here means replaying the clipboard as
// synthesized keystrokes — it works on any guest, in any state (login
// prompt, TTY, installer), with no agent.

const XK_Return = 0xff0d;
const XK_Tab = 0xff09;

// X11 keysyms are identical to Unicode for Latin-1; other printable codepoints
// use the standard 0x01000000-prefixed Unicode keysym form.
function unicodeKeysym(codepoint) {
  return codepoint <= 0xff ? codepoint : (0x01000000 | codepoint);
}

// Named keys and held modifiers of the key bar for phones (KeyBar.jsx).
const NAMED = {
  escape: 0xff1b, tab: XK_Tab, enter: XK_Return, backspace: 0xff08, insert: 0xff63, delete: 0xffff,
  home: 0xff50, left: 0xff51, up: 0xff52, right: 0xff53, down: 0xff54, pageup: 0xff55, pagedown: 0xff56, end: 0xff57,
};
const HELD = { ctrl: 0xffe3, alt: 0xffe9, shift: 0xffe1 };

/** The keysym of a named key ("up", "f5") or a character, or null. */
export function keysymOf(key) {
  if (key in NAMED) return NAMED[key];
  const number = /^f(\d+)$/.exec(key)?.[1];
  if (number) return 0xffbd + Number(number);
  return [...key].length === 1 ? unicodeKeysym(key.codePointAt(0)) : null;
}

/** Press one key with the modifiers in `held` ({ ctrl, alt, shift }) down. */
export function pressInVnc(rfb, key, held = {}) {
  const keysym = keysymOf(key);
  if (!rfb || keysym === null) return;
  const down = Object.keys(HELD).filter((name) => held[name]);
  for (const name of down) rfb.sendKey(HELD[name], null, true);
  rfb.sendKey(keysym, null);
  for (const name of down.reverse()) rfb.sendKey(HELD[name], null, false);
}

export async function readClipboardText() {
  if (navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      // Permission denied or unsupported (e.g. older Firefox) — fall through
      // to a manual prompt, which still lets the user Ctrl+V the text in.
    }
  }
  return window.prompt('Paste the text to send to the VM:') ?? '';
}

// Types `text` into the guest one key press/release at a time. The small
// per-character delay keeps slow guests (BIOS, GRUB, installers) from
// dropping keys. Returns the number of characters sent. `shouldStop` is
// polled between characters so callers can abort on unmount/disconnect;
// noVNC's sendKey is itself a no-op once the connection is gone.
export async function typeIntoVnc(rfb, text, { charDelayMs = 10, shouldStop = () => false } = {}) {
  let sent = 0;

  for (const ch of text.replace(/\r\n?/g, '\n')) {
    if (!rfb || shouldStop()) break;

    let keysym;
    if (ch === '\n') keysym = XK_Return;
    else if (ch === '\t') keysym = XK_Tab;
    else {
      const cp = ch.codePointAt(0);
      if (cp < 0x20) continue; // other control characters have no key
      keysym = unicodeKeysym(cp);
    }

    rfb.sendKey(keysym, null); // press + release
    sent += 1;
    if (charDelayMs > 0) await new Promise((r) => setTimeout(r, charDelayMs));
  }

  return sent;
}
