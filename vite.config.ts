import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createApiMiddleware } from './server/api.mjs';

/**
 * Mounts the shared SQLite-backed API into both `vite` (dev) and
 * `vite preview`, so data survives restarts and is shared across browsers.
 */
function showcaseApiPlugin(): Plugin {
  return {
    name: 'showcase-api',
    configureServer(server) {
      server.middlewares.use(createApiMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createApiMiddleware());
    },
  };
}

export default defineConfig({
  plugins: [react(), showcaseApiPlugin()],
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
});
