import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Builds the React workspaces (src/renderer) into one classic script + stylesheet that
// src/ui/index.html loads: src/ui/gen/workspaces.js and workspaces.css.
export default defineConfig({
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: 'src/ui/gen',
    emptyOutDir: true,
    sourcemap: true,
    lib: {
      entry: 'src/renderer/main.tsx',
      name: 'JapeWorkspaces',
      formats: ['iife'],
      fileName: () => 'workspaces.js',
      cssFileName: 'workspaces',
    },
  },
});
