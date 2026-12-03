// Build della demo: tutto (app + "server" + SQLite) in un unico file HTML
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const shim = (f: string) => fileURLToPath(new URL(`./demo/shims/${f}`, import.meta.url));

export default defineConfig({
  root: 'demo',
  base: './',
  plugins: [react()],
  resolve: {
    alias: [
      { find: 'node:crypto', replacement: shim('crypto.ts') },
      { find: 'node:fs', replacement: shim('fs.ts') },
      { find: 'node:path', replacement: shim('path.ts') },
      { find: 'node:module', replacement: shim('module.ts') },
      // export paghe: finestra di salvataggio di claude.ai invece del link di download
      { find: /^.*\/lib\/download$/, replacement: shim('download.ts') },
    ],
  },
  build: {
    outDir: '../dist-demo',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
