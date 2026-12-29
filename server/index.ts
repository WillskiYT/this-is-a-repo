import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { NET } from '../shared/config';
import { parseClientMsg, type ServerMsg } from '../shared/protocol';
import { Rooms, type Link, type Room } from './rooms';

const PORT = Number(process.env.PORT) || NET.port;
/** Testing aid: adds this much delay in each direction. */
const LAG = Number(process.env.LAG_MS) || 0;
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary',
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
  let room: Room | null = null, slot = -1, badJoins = 0, count = 0, windowStart = Date.now(), heard = Date.now();
  const later = (f: () => void) => { if (LAG) setTimeout(f, LAG); else f(); };
  const link: Link = {
    send(m: ServerMsg) {
      const text = JSON.stringify(m);          // now, so a delayed send cannot show later changes
      later(() => { if (ws.readyState === ws.OPEN) ws.send(text); });
    },
    close() { later(() => ws.close()); },
  };

  const beat = setInterval(() => {
    if (Date.now() - heard > NET.timeoutMs) ws.terminate(); else ws.ping();
  }, NET.heartbeatMs);
  ws.on('pong', () => { heard = Date.now(); });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    clearInterval(beat);
    room?.drop(slot, link);
    room = null;
  });

  ws.on('message', (data, binary) => {
    const now = heard = Date.now();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (binary || ++count > NET.maxMessagesPerSecond) return;
    const m = parseClientMsg(data.toString());
    if (m) later(() => handle(m));
  });

  function handle(m: NonNullable<ReturnType<typeof parseClientMsg>>) {
    if (ws.readyState !== ws.OPEN) return;
    if (m.t === 'create' || m.t === 'join') {
      if (room) return;
      const r = m.t === 'create' ? rooms.create(m.solo) : rooms.map.get(m.code);
      const got = !r ? (m.t === 'create' ? 'busy' : 'not_found')
        : r.add(link, m.name, m.t === 'join' ? m.token : undefined, m.t === 'join' && !!m.takeover);
      if (typeof got === 'number') { room = r!; slot = got; return; }
      link.send({ t: 'error', error: got });
      if (++badJoins >= NET.maxBadJoins) link.close();
      return;
    }
    if (m.t === 'leave') { room?.drop(slot, link); room = null; return; }
    room?.handle(slot, m);
  }
});

let last = Date.now();
setInterval(() => { const n = Date.now(); rooms.tick(Math.min(1, (n - last) / 1000)); last = n; }, 100);
setInterval(() => rooms.sweep(), 60_000);

http.listen(PORT, () => console.log(`Blue Bear Candy Co. is open at http://localhost:${PORT}${LAG ? `  (+${LAG} ms test lag each way)` : ''}`));
