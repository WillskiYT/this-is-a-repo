// npm run dev: game server and page with live reload, at http://localhost:5173
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (...args) => spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
const kids = [
  run(path.join('node_modules', 'tsx', 'dist', 'cli.mjs'), 'watch', '--clear-screen=false', 'server/index.ts'),
  run(path.join('node_modules', 'vite', 'bin', 'vite.js')),
];
const stop = () => { kids.forEach((k) => k.kill()); process.exit(); };
kids.forEach((k) => k.on('exit', stop));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
