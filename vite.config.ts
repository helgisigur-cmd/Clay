import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative paths so the built app works from any folder or host
  // (GitHub Pages, a personal server, or a library server).
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1000 },
  test: { environment: 'node', setupFiles: ['tests/setup.ts'] },
});
