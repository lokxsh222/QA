import "./loadEnv";
import { resolve } from "path";
import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./api/routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { launchAllAgents } from "./core/agentLauncher";
import { repoSnapshotStorageMode } from "./core/repoBlobStore";
import { db, getDatabaseHost, isAzureDatabase, localDatabaseSetupHint, databaseSchemaSetupHint, verifyDatabaseConnection, verifyDatabaseSchema } from "./core/db";
import { CORS_ORIGINS, BASE_PATH as CONFIG_BASE_PATH, apiPath, JIRA_REDIRECT_URI } from "./config";

const dataPath = resolve(process.cwd(), "data", "projects.json");
if (db) {
  const host = getDatabaseHost();
  const target = isAzureDatabase() ? "Azure PostgreSQL" : "PostgreSQL";
  console.log(`[server] Project storage: ${target}${host ? ` (${host})` : ""}`);
  console.log(`[server] Repo snapshot storage: ${repoSnapshotStorageMode()}`);
} else {
  console.log(`[server] Repo snapshot storage: ${repoSnapshotStorageMode()}`);
  console.log(
    `[server] Project storage: local JSON file at ${dataPath} — set DATABASE_URL in .env to use Postgres`,
  );
}

const BASE_PATH = CONFIG_BASE_PATH;

const app = express();
const httpServer = createServer(app);

const corsOrigins = (CORS_ORIGINS || "http://localhost:8080")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (corsOrigins.includes("*") || corsOrigins.includes(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-BA-User-Id");
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

// Pre-merge clients and window.location navigations may call /api/* without the ingress subpath.
app.use((req, res, next) => {
  if (BASE_PATH && req.path.startsWith("/api")) {
    res.setHeader("Cache-Control", "no-store");
    res.redirect(307, apiPath(req.originalUrl));
    return;
  }
  next();
});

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
  await registerRoutes(httpServer, router as express.Express);

  // When deployed under a subpath (BASE_PATH=/sdlc-frontend), redirect bare `/` to the app root.
  if (BASE_PATH) {
    app.get("/", (req, res) => {
      const query = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
      res.setHeader("Cache-Control", "no-store");
      res.redirect(302, `${BASE_PATH}/${query}`.replace(/\/\?/, "?"));
    });
  }

  app.use(BASE_PATH || "/", router);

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
    serveStatic(staticRouter as express.Express);
    app.use(BASE_PATH || "/", staticRouter);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, staticRouter as express.Express);
    app.use(BASE_PATH || "/", staticRouter);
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
      if (BASE_PATH) {
        log(`app URL: http://localhost:${port}${BASE_PATH}/`, "server");
      }
      if (JIRA_REDIRECT_URI) {
        log(
          `Jira OAuth callback (must match Atlassian app settings exactly): ${JIRA_REDIRECT_URI}`,
          "jira-oauth",
        );
      }

      if (db) {
        void verifyDatabaseConnection().then((ok) => {
          if (ok) {
            log(`database connected (${getDatabaseHost() ?? "unknown"})`, "db");
            void verifyDatabaseSchema().then((schemaOk) => {
              if (!schemaOk) {
                log(databaseSchemaSetupHint(), "db");
              }
            });
          } else if (isAzureDatabase()) {
            log(
              "Azure DB unreachable — connect VPN, allowlist your IP in Azure firewall, then restart",
              "db",
            );
          } else {
            log(localDatabaseSetupHint(), "db");
          }
        });
      }

      // Auto-launch all 9 Python agent backends
      launchAllAgents();
    },
  );
})();
