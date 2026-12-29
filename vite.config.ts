import { defineConfig } from 'vite';

export default defineConfig({
  root: 'client',
  publicDir: '../public',
  build: { outDir: '../dist', emptyOutDir: true, assetsDir: 'build', target: 'es2022', chunkSizeWarningLimit: 6000 },
  server: { port: 5173, proxy: { '/ws': { target: 'ws://localhost:2130', ws: true } } },
});
