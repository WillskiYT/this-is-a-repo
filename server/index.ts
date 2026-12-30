import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { NET } from '../shared/config';
import type { ServerMsg } from '../shared/protocol';
import { Rooms, type Link } from './rooms';
import { Session } from './session';

const PORT = Number(process.env.PORT) || NET.port;
/** Testing aid: adds this much delay in each direction. */
const LAG = Number(process.env.LAG_MS) || 0;
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg',
  '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.wasm': 'application/wasm', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.svg': 'image/svg+xml', '.json': 'application/json',
};

const http = createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = path.resolve(DIST, '.' + (url === '/' ? '/index.html' : url));
    if (!file.startsWith(DIST + path.sep)) throw new Error('outside');
    const st = await stat(file);
    if (!st.isFile()) throw new Error('not a file');
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-length': st.size,
      'cache-control': url.startsWith('/build/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'last-modified': st.mtime.toUTCString(), 'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Nothing here. Definitely no candy.');
  }
});

// Before the WebSocket server, which would otherwise rethrow the error first.
http.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Close the other copy of the game first.` : e);
  process.exit(1);
});

const rooms = new Rooms();
const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: NET.maxMessageBytes });

wss.on('connection', (ws: WebSocket) => {
  let heard = Date.now();
  const later = (f: () => void) => { if (LAG) setTimeout(f, LAG); else f(); };
  const link: Link = {
    send(m: ServerMsg) {
      const text = JSON.stringify(m);          // now, so a delayed send cannot show later changes
      later(() => { if (ws.readyState === ws.OPEN) ws.send(text); });
    },
    close() { later(() => ws.close()); },
  }, session = new Session(rooms, link);

  const beat = setInterval(() => {
    if (Date.now() - heard > NET.timeoutMs) ws.terminate(); else ws.ping();
  }, NET.heartbeatMs);
  ws.on('pong', () => { heard = Date.now(); });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    clearInterval(beat);
    session.gone();
  });

  ws.on('message', (data, binary) => {
    heard = Date.now();
    const m = binary ? null : session.read(data.toString());
    if (m) later(() => { if (ws.readyState === ws.OPEN) session.handle(m); });
  });
});

let last = Date.now();
setInterval(() => { const n = Date.now(); rooms.tick(Math.min(1, (n - last) / 1000)); last = n; }, 100);
setInterval(() => rooms.sweep(), 60_000);

http.listen(PORT, () => console.log(`Blue Bear Candy Co. is open at http://localhost:${PORT}${LAG ? `  (+${LAG} ms test lag each way)` : ''}`));
