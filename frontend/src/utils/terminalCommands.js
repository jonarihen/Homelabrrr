// Finds the last command and its output in the text of a terminal (pure).
//
// A shell does not say where a command begins; its prompt is the only sign. The
// console remembers the text left of the cursor when somebody starts typing,
// which usually is the prompt, and here it is looked up again.

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PROMPT_ENDS = '$#%>❯➜λ»';
const GUESS = new RegExp(`^(.{0,200}?[${PROMPT_ENDS}])(\\s|$)`);

/** Matches a line that starts with this prompt, also in another directory. Group 1 is what was typed. */
export function promptPattern(prompt) {
  const text = prompt.trimEnd();
  if (!text) return null;
  // "user@host:~/dir$": the part up to the path stays, and so does the end.
  const at = text.search(/[\s:~/]/);
  const body = at > 0 ? `${escape(text.slice(0, at))}[\\s:~/].*?${escape(text.at(-1))}` : escape(text);
  return new RegExp(`^${body}(?:\\s+(.*))?$`, 's');
}

const typedAt = (pattern, line) => { const found = pattern.exec(line); return found ? (found[1] || '').trim() : null; };

function choosePattern(lines, hints) {
  const here = lines.at(-1);
  // Newest first.
  const known = hints.map((prompt) => ({ pattern: promptPattern(prompt), shell: PROMPT_ENDS.includes(prompt.trimEnd().at(-1) || ' ') })).filter(({ pattern }) => pattern).reverse();
  // Back at a prompt: the same prompt started the last command. This passes over
  // questions a program asked, such as "Continue? [Y/n]".
  const same = known.find(({ pattern }) => pattern.test(here));
  if (same) return same.pattern;
  const wasUsed = (pattern) => lines.some((line) => typedAt(pattern, line));
  // One nobody typed at here, such as on another host: it waits at the end of the
  // line and has a command further up. Output may contain such characters too.
  const found = GUESS.exec(here);
  const guess = found && promptPattern(found[1]);
  if (guess && found[1] === here && wasUsed(guess)) return guess;
  // Still running: a prompt counts when something was typed at it that can be
  // seen (a password cannot), and looks like that of a shell first.
  const used = known.filter(({ pattern }) => wasUsed(pattern));
  return used.find(({ shell }) => shell)?.pattern || guess || used[0]?.pattern || null;
}

/**
 * `lines` is the text up to the cursor, `hints` the prompts typed at, oldest
 * first. Returns { command, line, output } or null when none is recognised;
 * `line` is the command with its prompt. Both are empty when that line is gone,
 * because the screen was cleared or the output is longer than the history.
 */
export function lastCommand(lines, hints = []) {
  const text = lines.map((line) => line.trimEnd());
  while (text.length && !text.at(-1)) text.pop();
  const pattern = text.length ? choosePattern(text, hints) : null;
  if (!pattern) return null;
  let end = text.length;
  // The last line, when it is a prompt, is where the next command goes.
  if (typedAt(pattern, text[end - 1]) !== null) end -= 1;
  for (let i = end - 1; i >= 0; i -= 1) {
    const command = typedAt(pattern, text[i]);
    if (command === null) continue;
    if (!command) { end = i; continue; } // Enter on an empty line
    return { command, line: text[i], output: text.slice(i + 1, end).join('\n').trimEnd() };
  }
  const output = text.slice(0, end).join('\n').trimEnd();
  return output && end < text.length ? { command: '', line: '', output } : null;
}
