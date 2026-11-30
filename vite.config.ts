import { defineConfig } from 'vite';

// base './' so the built game works from any folder (itch.io, GitHub Pages, a desktop wrapper for Steam).
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 2000 },
});
