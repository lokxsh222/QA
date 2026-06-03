import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const backendTarget =
  process.env.VITE_PROXY_TARGET ||
  `http://127.0.0.1:${process.env.BACKEND_PORT || '8080'}`;

export default defineConfig({
  // Local dev: /frontend/. Docker/AKS build sets VITE_BASE=/qa-agent-frontend/frontend/
  base: process.env.VITE_BASE || '/frontend/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  server: {
    port: parseInt(process.env.PORT || '5173', 10),
    strictPort: false,
    proxy: {
      '/qa-agent-backend': {
        target: backendTarget,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('Accept-Encoding', 'identity');
          });
        },
      },
      /** Legacy unprefixed paths (transition). */
      '/api': {
        target: backendTarget,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('Accept-Encoding', 'identity');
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
