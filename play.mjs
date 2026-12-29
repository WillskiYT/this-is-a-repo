// Starts Blue Bear Candy Co. and opens it in your browser. Needs Node.js 18 or newer.
//   node play.mjs           play with a friend over the internet
//   node play.mjs --solo    this computer (and home network) only
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 2130;
const local = `http://localhost:${port}`;
const solo = process.argv.includes('--solo');

const children = [];
let stopping = false;
const stop = (code) => {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill();
  process.exit(code);
};
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => stop(0));

function openBrowser(url) {
  if (process.env.NO_OPEN) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore' }).on('error', () => { /* the address is printed too */ });
}

function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'dist-server', 'index.mjs')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT: String(port) } });
  children.push(server);
  server.on('exit', (code) => { if (!stopping) console.error('The game stopped.'); stop(code ?? 1); });
  return new Promise((ready) => server.stdout.once('data', ready));
}

// The last release built with a Go version that still runs on macOS 10.15 and 11.
const OLD = '2025.4.0';
const OLD_SHA256 = {
  x64: 'b5e8afdb58fc89f7f9cf499d6a593aa5284644054bc5f5c46649d3628812c0e2',
  arm64: '7a9f9d72895cf3c5374327f65472789259eaedd82af93ac16f82035109fa121f',
};

/** Path to a Cloudflare tunnel program that runs on this computer, downloading it the first time. */
async function tunnelProgram() {
  if (process.env.CLOUDFLARED_BIN) return process.env.CLOUDFLARED_BIN;
  const mac = process.platform === 'darwin', win = process.platform === 'win32';
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  const asset = mac ? `cloudflared-darwin-${arch}.tgz` : win ? 'cloudflared-windows-amd64.exe' : `cloudflared-linux-${arch}`;
  const oldMac = mac && parseInt(os.release(), 10) < 21;                 // Darwin 21 is macOS 12
  const dir = path.join(root, 'tunnel');
  for (const version of oldMac ? [OLD] : mac ? ['latest', OLD] : ['latest']) {
    const bin = path.join(dir, `cloudflared-${version}${win ? '.exe' : ''}`);
    if (!existsSync(bin)) {
      console.log('Getting the free tunnel program from Cloudflare (20 to 60 MB, first time only)...');
      const base = 'https://github.com/cloudflare/cloudflared/releases';
      const res = await fetch(version === 'latest' ? `${base}/latest/download/${asset}` : `${base}/download/${version}/${asset}`);
      if (!res.ok) throw new Error(`The download failed (${res.status}).`);
      const data = Buffer.from(await res.arrayBuffer());
      if (version === OLD && createHash('sha256').update(data).digest('hex') !== OLD_SHA256[process.arch]) throw new Error('The download was damaged.');
      mkdirSync(dir, { recursive: true });
      const part = path.join(dir, 'download');
      writeFileSync(part, data);
      if (mac) {
        const tar = spawnSync('tar', ['-xzf', part, '-C', dir]);
        rmSync(part);
        if (tar.status !== 0) throw new Error('The download could not be unpacked.');
        renameSync(path.join(dir, 'cloudflared'), bin);
      } else renameSync(part, bin);
      chmodSync(bin, 0o755);
    }
    if (spawnSync(bin, ['--version'], { stdio: 'ignore' }).status === 0) return bin;
  }
  throw new Error('The tunnel program does not run on this computer.');
}

/** Resolves with the public address once it really works. */
function openTunnel(bin) {
  return new Promise((resolve, reject) => {
    const tunnel = spawn(bin, ['tunnel', '--no-autoupdate', '--url', local], { stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(tunnel);
    let log = '', done = false;
    const fail = (why) => { if (done) return; done = true; tunnel.kill(); reject(new Error(`${why}\n\n${log.slice(-1500)}`)); };
    const timer = setTimeout(() => fail('Cloudflare did not answer within a minute.'), 60_000);
    const read = (d) => {
      if (done) return;
      log += d;
      const link = log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
      if (link && /Registered tunnel connection/.test(log)) { done = true; clearTimeout(timer); resolve(link[0]); }
    };
    tunnel.stdout.on('data', read);
    tunnel.stderr.on('data', read);
    tunnel.on('error', (e) => { clearTimeout(timer); fail(e.message); });
    tunnel.on('exit', () => {
      clearTimeout(timer);
      if (done && !stopping) console.error('\nThe public link closed, so your friend cannot connect. Press Ctrl+C and start again for a new one.');
      fail('The tunnel closed.');
    });
  });
}

await startServer();
if (solo) {
  console.log(`\n  The warehouse is open: ${local}\n\n  Keep this window open while you play. Ctrl+C closes the game.\n`);
  openBrowser(local);
} else {
  console.log('Opening a link for your friend...');
  try {
    const link = await openTunnel(await tunnelProgram());
    const mine = `${local}/?public=${encodeURIComponent(link)}`;
    console.log(`\n  You play here:        ${mine}\n  Your friend's link:   ${link}\n\n  "Copy invite link" in the game's menu takes your friend straight to your room.\n  Keep this window open while you play. Ctrl+C closes the game.\n`);
    openBrowser(mine);
  } catch (e) {
    console.error(`\nCould not open a link for your friend: ${e.message}\n\n  You can still play on this computer: ${local}\n`);
    openBrowser(local);
  }
}
