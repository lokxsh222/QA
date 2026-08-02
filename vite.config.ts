import { config as loadDotenv } from "dotenv";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { metaImagesPlugin } from "./vite-plugin-meta-images";
import { resolveBasePath } from "./shared/basePath";

loadDotenv({ path: path.resolve(import.meta.dirname, ".env"), quiet: true });

const appBase = resolveBasePath();

export default defineConfig({
  base: appBase ? `${appBase}/` : "/",
  plugins: [
    react(),
    tailwindcss(),
    metaImagesPlugin(),
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer(),
          ),
          await import("@replit/vite-plugin-dev-banner").then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "dashboard", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  css: {
    postcss: {
      plugins: [],
    },
  },
  root: path.resolve(import.meta.dirname, "dashboard"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Bundle ALL mermaid-related modules into a single chunk.
          // This prevents Mermaid's internal dynamic imports from creating
          // separate chunk files that break when deployment hashes change.
          if (
            id.includes('node_modules/mermaid') ||
            id.includes('node_modules/@mermaid') ||
            id.includes('node_modules/dagre-d3-es') ||
            id.includes('node_modules/d3') ||
            id.includes('node_modules/khroma') ||
            id.includes('node_modules/dompurify')
          ) {
            return 'mermaid';
          }
        },
      },
    },
  },
  optimizeDeps: {
    include: ['mermaid'],
    exclude: [],
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    alias: {
      "@": path.resolve(import.meta.dirname, "dashboard", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
});
