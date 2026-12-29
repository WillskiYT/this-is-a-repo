import { defineConfig } from 'vite';

export default defineConfig({
  root: 'client',
  publicDir: '../public',
  build: { outDir: '../dist', emptyOutDir: true, assetsDir: 'build', target: ['es2020', 'safari15', 'chrome109', 'firefox115'], chunkSizeWarningLimit: 6000 },
  server: { port: 5173, proxy: { '/ws': { target: 'ws://localhost:2130', ws: true } } },
});
