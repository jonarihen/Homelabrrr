const NAME_LENGTH = 40;

/** A name to start from when a command is saved out of the terminal. */
export function nameFor(command) {
  const line = command.trim().split('\n')[0].replace(/^sudo\s+/, '').replace(/\s+/g, ' ');
  return line.length > NAME_LENGTH ? `${line.slice(0, NAME_LENGTH - 1).trimEnd()}…` : line;
}

/** Every word has to be in the name or the command; names that start with the search come first. */
export function findCommands(commands, query) {
  const wanted = query.toLowerCase().trim();
  const words = wanted.split(/\s+/);
  const begins = ({ name }) => Number(name.toLowerCase().startsWith(wanted));
  return commands
    .filter(({ name, command }) => words.every((word) => `${name}\n${command}`.toLowerCase().includes(word)))
    .sort((a, b) => begins(b) - begins(a) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
