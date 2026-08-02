import "./loadEnv";
import { resolve } from "path";
import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { launchAllAgents } from "./agentLauncher";
import { db } from "./db";
import { resolveBasePath } from "../shared/basePath";

const dataPath = resolve(process.cwd(), "data", "projects.json");
if (db) {
  console.log("[server] Project storage: PostgreSQL (DATABASE_URL is set)");
} else {
  console.log(
    `[server] Project storage: local JSON file at ${dataPath} — set DATABASE_URL in .env to use Postgres`,
  );
}

const BASE_PATH = resolveBasePath();
const app = express();
const httpServer = createServer(app);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    limit: "100mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  const router = express.Router();
  await registerRoutes(httpServer, router);

  // Redirect root to base path
  app.get("/", (_req, res) => {
    res.redirect(BASE_PATH);
  });

  // Mount all routes under the base path
  app.use(BASE_PATH, router);

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  const staticRouter = express.Router();
  if (process.env.NODE_ENV === "production") {
    serveStatic(staticRouter);
    app.use(BASE_PATH, staticRouter);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, staticRouter);
    app.use(BASE_PATH, staticRouter);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "8080", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
    },
    () => {
      log(`serving on port ${port}`);

      // Auto-launch all 9 Python agent backends
      launchAllAgents();
    },
  );
})();
