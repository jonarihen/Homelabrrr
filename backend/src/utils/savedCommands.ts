// Commands a person keeps for the SSH console. They are typed into a shell, so a
// name that hides what it runs, or an escape sequence inside one, is refused.
import { httpError } from './httpError.ts';

export const MAX_SAVED_COMMANDS = 200;
const MAX_NAME = 64;
const MAX_COMMAND = 4000;

export function savedCommand(body: any): { name: string; command: string; run: boolean } {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > MAX_NAME || /[\p{Cc}\p{Cf}]/u.test(name)) throw httpError(400, `Give the command a name of up to ${MAX_NAME} characters`);
  const command = typeof body.command === 'string' ? body.command.replace(/\r\n?/g, '\n').trim() : '';
  if (!command) throw httpError(400, 'Enter the command');
  if (command.length > MAX_COMMAND) throw httpError(400, `A command can have up to ${MAX_COMMAND} characters`);
  if (/[^\P{Cc}\n\t]/u.test(command)) throw httpError(400, 'The command contains control characters, which cannot be saved');
  return { name, command, run: body.run === true };
}
