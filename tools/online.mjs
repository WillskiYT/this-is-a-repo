// npm run online: builds the game, starts the server, and opens a free public link to it.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(root, 'node_modules', ...p);
const port = Number(process.env.PORT) || 2130;
const children = [];
const stop = (code) => { for (const c of children) c.kill(); process.exit(code); };
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

const build = spawnSync(process.execPath, [at('vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) stop(1);

const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT: String(port) } });
children.push(server);
server.on('exit', (c) => { console.error('The game server stopped.'); stop(c ?? 1); });
await new Promise((r) => server.stdout.once('data', (d) => { process.stdout.write(d); r(); }));

console.log('Opening a public link. The first time, this downloads Cloudflare\'s tunnel program (about 40 MB).');
const tunnel = spawn(process.execPath, [at('cloudflared', 'lib', 'cloudflared.js'), 'tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
children.push(tunnel);
let link = '', log = '';
const read = (d) => {
  log = (log + d).slice(-4000);
  const m = !link && log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (!m) return;
  link = m[0];
  console.log(`\n  Open this yourself, then send it to your friend:\n\n    ${link}\n\n  The link works until you close this window (Ctrl+C). You get a new one each time.\n`);
};
tunnel.stdout.on('data', read);
tunnel.stderr.on('data', read);
tunnel.on('exit', () => {
  console.error(link ? '\nThe public link closed. Run this again for a new one.' : `\nCould not open a public link. You can still play at http://localhost:${port}\n\n${log}`);
  if (link) stop(1);
});
