import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The backend runs on :8080. In dev we proxy every API prefix to it so the
// browser talks to a single origin and we never need CORS. In production the
// built assets are served by Fastify itself (see src/server.ts), same origin.
const API_PREFIXES = ['/sessions', '/traces', '/customers', '/ops', '/approvals', '/health'];

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: Object.fromEntries(
      API_PREFIXES.map((p) => [p, { target: 'http://localhost:8080', changeOrigin: true }]),
    ),
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
  },
});
