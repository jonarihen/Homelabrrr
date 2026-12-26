// How pg_dump and pg_restore are told where to connect. A password inside the
// URL would be on the command line, readable by anyone who can list processes,
// for the whole run; libpq reads it from PGPASSWORD instead.
export function pgCommandTarget(connectionString: string): { dbname: string; env: NodeJS.ProcessEnv } {
  let url: URL;
  try { url = new URL(connectionString); } catch { return { dbname: connectionString, env: process.env }; }
  const password = url.password ? decodeURIComponent(url.password) : url.searchParams.get('password') || '';
  url.password = '';
  url.searchParams.delete('password');
  return { dbname: url.toString(), env: password ? { ...process.env, PGPASSWORD: password } : process.env };
}
