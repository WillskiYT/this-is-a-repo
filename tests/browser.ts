/**
 * Shared by the browser play tests: `npm run build && npm run test:game`
 * Needs Playwright (`npx playwright install chromium` once, if it is not already on the machine).
 * LAG_MS adds that much delay each way; the default of 50 is a 100 ms round trip.
 * PAGES=1 plays the copy without a game server (`npm run pages`): plain files, and browsers that talk to each other.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as { chromium: { launch(o: object): Promise<any> } };
export const OUT = 'test-results', LAG = process.env.LAG_MS ?? '50';
export const PAGES = !!process.env.PAGES;
mkdirSync(OUT, { recursive: true });

/** Serves docs/ from a subfolder, like GitHub Pages does. */
const files = (port: number) => new Promise<Server>((done) => {
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
  const s = createServer((q, r) => {
    const p = new URL(q.url!, 'http://x').pathname, f = p.startsWith('/this-is-a-repo/') ? p.slice(16) || 'index.html' : '';
    try { r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }).end(readFileSync(path.join('docs', f))); } catch { r.writeHead(404).end(); }
  }).listen(port, () => done(s));
});

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const until = async (p: any, expr: string, ms = 15000) => { try { await p.waitForFunction(expr, null, { timeout: ms, polling: 50 }); return true; } catch { return false; } };
export const click = (p: any, sel: string) => p.evaluate((s: string) => (document.querySelector(s) as HTMLElement).click(), sel);
export const free = (p: any) => p.evaluate('__game.input.forced = true');      // play without capturing the mouse
export const text = (p: any, sel: string) => p.evaluate((s: string) => document.querySelector(s)!.textContent, sel);
export const fill = (p: any, sel: string, v: string) => p.evaluate((a: string[]) => { (document.querySelector(a[0]) as HTMLInputElement).value = a[1]; }, [sel, v]);
export const at = (p: any) => p.evaluate(() => ({ ...(window as any).__game.body.pos }));
export const place = (p: any, x: number, z: number, yaw: number, pitch = 0) => p.evaluate((v: number[]) => {
  const g = (window as any).__game; g.body.place(v[0], 0.02, v[1]); g.me.prev.copy(g.body.pos); g.me.aboard = false; g.me.yaw = v[2]; g.me.pitch = v[3];
}, [x, z, yaw, pitch]);

/** Starts a server and a browser, runs the test, and always cleans up. */
export async function play(name: string, test: (t: { url: string; browser: any; server: { stop(): void; start(): Promise<void> }; problems: string[]; open: (who: string, context: any, link?: string) => Promise<any>; ready: (p: any) => Promise<void>; check: (name: string, ok: unknown, extra?: unknown) => void }) => Promise<void>) {
  const port = 2300 + Math.floor(Math.random() * 6000), url = `http://localhost:${port}/${PAGES ? 'this-is-a-repo/' : ''}`, problems: string[] = [];
  let failed = 0, proc: ChildProcess | null = null, web: Server | null = null;
  const check = (what: string, ok: unknown, extra: unknown = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra === '' ? '' : `  (${typeof extra === 'string' ? extra : JSON.stringify(extra)})`}`); };
  const server = {
    async start() {
      if (PAGES) {
        web ??= await files(port);
        const { PeerServer } = require('peer') as { PeerServer(o: object, up: () => void): unknown };
        await new Promise<void>((r) => { PeerServer({ port: port + 1, host: '127.0.0.1', path: '/' }, () => r()); });
        return;
      }
      proc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT: String(port), LAG_MS: LAG }, stdio: ['ignore', 'pipe', 'inherit'] });
      await new Promise((r) => proc!.stdout!.once('data', r));
    },
    stop() { proc?.kill(); },
  };
  /** Everything runs as normal, but only one frame every 4 s is drawn: without a graphics card, drawing starves the rest. */
  const ready = async (p: any) => {
    await p.waitForFunction('window.__game', null, { timeout: 90000, polling: 100 });
    await p.evaluate(() => { const v = (window as any).__game.view, draw = v.render.bind(v); let last = 0; let due = false; v.render = (...x: unknown[]) => { due = performance.now() - last > 4000; if (due) { draw(...x); last = performance.now(); } };
      // The van's mirrors are pictures too: draw them only after a drawn frame. `true` in __still stops them altogether.
      const m = (window as any).__game.mirrors, mirror = m.draw.bind(m), gl = v.gl, paint = gl.render.bind(gl); m.draw = (...x: unknown[]) => { gl.render = due && !(window as any).__still ? paint : () => {}; mirror(...x); gl.render = paint; }; });
  };
  let browser: any;
  try {
    await server.start();
    browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
    const open = async (who: string, context: any, link = url) => {
      const p = await context.newPage();
      // Tiny and low quality: machines without a graphics card draw this very slowly.
      await p.setViewportSize({ width: 256, height: 144 });
      await p.addInitScript(() => { if (!localStorage.getItem('bbcc.settings')) localStorage.setItem('bbcc.settings', JSON.stringify({ quality: 'low' })); });
      if (PAGES) await p.addInitScript(`window.__peer = { host: 'localhost', port: ${port + 1}, path: '/', config: { iceServers: [] } }`);
      await p.addInitScript('window.__name = (f) => f');       // the TypeScript runner wraps named functions with this
      p.on('pageerror', (e: Error) => problems.push(`${who}: ${e.message}`));
      p.on('console', (m: any) => { if (m.type() === 'error' && !/WebSocket|ERR_CONNECTION/.test(m.text())) problems.push(`${who}: ${m.text()}`); });
      await p.goto(link);
      await ready(p);
      return p;
    };
    await test({ url, browser, server, problems, open, ready, check });
    check('no errors in any browser', problems.length === 0, problems.slice(0, 5));
  } catch (e) { failed++; console.error(e); } finally { await browser?.close(); server.stop(); }
  console.log(failed ? `\n${name}: ${failed} FAILED` : `\n${name}: all good`);
  process.exit(failed ? 1 : 0);
}
