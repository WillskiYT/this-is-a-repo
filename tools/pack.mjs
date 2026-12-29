// npm run pack: makes release/BlueBearCandyCo, a copy that plays with only Node.js 18+ (no npm install).
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'release', 'BlueBearCandyCo');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ['dist', 'dist-server', 'play.mjs', 'CREDITS.md']) cpSync(path.join(root, f), path.join(out, f), { recursive: true });
writeFileSync(path.join(out, 'START HERE.txt'), `Blue Bear Candy Co.

1. Install Node.js 18 or newer from https://nodejs.org
2. Open a terminal in this folder.
3. Type:   node play.mjs

The game opens in your browser. Pick "Play solo", or "Host for two" and send your friend the invite link.
Your friend only needs a browser. Keep the terminal open while you play.

To play without the internet link, type:   node play.mjs --solo
`);
console.log(`Made ${path.relative(root, out)}`);
