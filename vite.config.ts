import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// `--mode pages` builds the copy that needs no game server (client/direct.ts), for GitHub Pages.
export default defineConfig(({ mode }) => ({
  root: 'client',
  base: './',
  publicDir: '../public',
  resolve: { alias: { 'node:crypto': fileURLToPath(new URL('./client/crypto.ts', import.meta.url)) } },
  build: { outDir: mode === 'pages' ? '../docs' : '../dist', emptyOutDir: true, assetsDir: 'build', target: ['es2020', 'safari15', 'chrome109', 'firefox115'], chunkSizeWarningLimit: 6000 },
  server: { port: 5173, proxy: { '/ws': { target: 'ws://localhost:2130', ws: true } } },
}));
