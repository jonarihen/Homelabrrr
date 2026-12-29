// A small SMTP server for tests: enough of the protocol for a real client to
// sign in and deliver over TLS, and a record of what it received.
import net from 'node:net';
import tls from 'node:tls';
import { fixtureA } from '../services/iloPinning.fixtures.ts';

export interface Received { from: string; to: string[]; login: string | null; encrypted: boolean; raw: string; text: string }

const decode = (raw: string) => raw.replace(/=\r\n/g, '').replace(/((?:=[0-9A-F]{2})+)/g, (bytes) => Buffer.from(bytes.replace(/=/g, ''), 'hex').toString('utf8'));

export async function startSmtpServer({ mode = 'starttls', password = 'secret' }: { mode?: 'starttls' | 'tls' | 'plain'; password?: string } = {}) {
  const mails: Received[] = [];
  const state = { refuse: '' as '' | 'rcpt' | 'busy' };
  const sockets = new Set<net.Socket>();

  const talk = (socket: net.Socket, encrypted: boolean) => {
    let mail = { from: '', to: [] as string[] };
    let login: string | null = null;
    let buffer = '';
    let inData = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const end = inData ? buffer.indexOf('\r\n.\r\n') : buffer.indexOf('\r\n');
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + (inData ? 5 : 2));
        if (inData) {
          mails.push({ ...mail, login, encrypted, raw: line, text: decode(line) });
          mail = { from: '', to: [] };
          inData = false;
          say('250 queued');
          continue;
        }
        const verb = line.split(' ')[0]!.toUpperCase();
        if (verb === 'EHLO') say(['250-test', ...(!encrypted && mode === 'starttls' ? ['250-STARTTLS'] : []), '250 AUTH PLAIN'].join('\r\n'));
        else if (verb === 'STARTTLS') {
          if (mode !== 'starttls') { say('502 not supported'); continue; }
          say('220 go');
          socket.removeListener('data', onData);
          talk(new tls.TLSSocket(socket, { isServer: true, key: fixtureA.key, cert: fixtureA.cert }), true);
          return;
        } else if (verb === 'AUTH') {
          const [, user, pass] = Buffer.from(line.split(' ')[2] || '', 'base64').toString().split('\0');
          login = user ?? null;
          say(pass === password ? '235 ok' : '535 wrong user name or password');
        } else if (verb === 'MAIL') {
          if (state.refuse === 'busy') { say('451 try again later'); continue; }
          mail.from = line.match(/<(.*?)>/)?.[1] || '';
          say('250 ok');
        } else if (verb === 'RCPT') {
          if (state.refuse === 'rcpt') { say('550 no such mailbox'); continue; }
          mail.to.push(line.match(/<(.*?)>/)?.[1] || '');
          say('250 ok');
        } else if (verb === 'DATA') { inData = true; say('354 go'); }
        else if (verb === 'QUIT') { say('221 bye'); socket.end(); }
        else say('250 ok');
      }
    };
    socket.on('data', onData);
    socket.on('error', () => {});
  };

  const accept = (encrypted: boolean) => (socket: net.Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    talk(socket, encrypted);
    socket.write('220 test ready\r\n');
  };
  const server = mode === 'tls' ? tls.createServer({ key: fixtureA.key, cert: fixtureA.cert }, accept(true)) : net.createServer(accept(false));
  server.on('tlsClientError', () => {});
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return {
    port: (server.address() as net.AddressInfo).port, mails, state,
    close: () => new Promise<void>((resolve) => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
}
