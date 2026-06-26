import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const backendTarget =
  process.env.VITE_PROXY_TARGET ||
  `http://127.0.0.1:${process.env.BACKEND_PORT || '8080'}`;

export default defineConfig({
  // Local dev: /frontend/ (start_qa-stack-mac.sh). AKS Docker build sets VITE_APP_BASE=/qa-agent-frontend/frontend/
  base: process.env.VITE_APP_BASE || '/frontend/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  server: {
    host: process.env.PORT ? '127.0.0.1' : true,
    port: parseInt(process.env.PORT || '5173', 10),
    strictPort: Boolean(process.env.PORT),
    proxy: {
      '/api': {
        target: backendTarget,
        changeOrigin: true,
        /** Avoid buffering streamed NDJSON (e.g. run-tests/stream) behind gzip/decode in dev. */
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('Accept-Encoding', 'identity');
          });
          proxy.on('proxyRes', (proxyRes, req) => {
            if (req.url?.includes('/stream')) {
              proxyRes.headers['cache-control'] = 'no-cache, no-transform';
              proxyRes.headers['x-accel-buffering'] = 'no';
            }
          });
        },
      },
      '/health': {
        target: backendTarget,
        changeOrigin: true,
      },
    },
  },
  preview: {
    // Container image sets PORT=8080; local `vite preview` keeps Vite default when PORT is unset.
    port: parseInt(process.env.PORT || '4173', 10),
    strictPort: true,
    host: true,
  },
});
