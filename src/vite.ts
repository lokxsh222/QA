import { type Express } from "express";
import { createServer as createViteServer, createLogger } from "vite";
import { type Server } from "http";
import viteConfig from "../vite.config";
import fs from "fs";
import path from "path";
import { nanoid } from "nanoid";

const viteLogger = createLogger();

export async function setupVite(server: Server, app: Express) {
  const base = (viteConfig.base ?? "/").toString().replace(/\/$/, "");
  const hmrPath = base ? `${base}/__vite_hmr` : "/__vite_hmr";

  const serverOptions = {
    middlewareMode: true,
    hmr: { server, path: hmrPath },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
        process.exit(1);
      },
    },
    server: serverOptions,
    appType: "custom",
  });

  // Never let Vite serve index.html for unmatched /api routes.
  app.use((req, res, next) => {
    if (!req.path.startsWith("/api")) {
      next();
      return;
    }
    res.status(404).json({
      message: `No API handler for ${req.method} ${req.originalUrl}`,
    });
  });

  app.use(vite.middlewares);

  app.use("/{*path}", async (req, res, next) => {
    if (req.path.startsWith("/api")) {
      return res.status(404).json({
        message: `No API handler for ${req.method} ${req.originalUrl}`,
      });
    }

    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "..",
        "dashboard",
        "index.html",
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`,
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}
