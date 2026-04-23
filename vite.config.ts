import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const backendTarget =
  process.env.VITE_PROXY_TARGET ||
  `http://127.0.0.1:${process.env.BACKEND_PORT || '8080'}`;

export default defineConfig({
  plugins: [react()],
  base: '/frontend/',
  server: {
    port: parseInt(process.env.PORT || '3000', 10),
    strictPort: true,
    proxy: {
      '/api': {
        target: backendTarget,
        changeOrigin: true,
      },
      '/health': {
        target: backendTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'build',
  },
});
