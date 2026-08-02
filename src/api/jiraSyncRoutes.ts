import { Router, type Request, type Response } from "express";
import { requireAuth } from "./authMiddleware";
import {
  databaseUnreachableMessage,
  isDatabaseUnreachableError,
} from "../core/db";
import {
  dedupeJiraSyncedProjects,
  listJiraEpicsForProjectWithAuth,
  listJiraProjectsForBaUser,
  previewJiraSyncWithAuth,
  resolveJiraAuthForRequest,
  syncJiraProjectIntoBaWithAuth,
} from "../core/jiraSyncService";
import type { JiraRemoteAuth } from "../core/jiraCredentialAuth";
import {
  fetchAccessibleResources,
  parseJiraSitesFromEnv,
  updateUserJiraSite,
  type AtlassianResource,
} from "../core/jiraOAuth";
import { resolveExecutionAccess } from "../core/executionAccess";

/** List Atlassian cloud sites for the resolved auth (OAuth or single-site API token). */
async function fetchJiraCloudSitesForAuth(auth: JiraRemoteAuth): Promise<AtlassianResource[]> {
  if (auth.kind === "oauth") {
    return fetchAccessibleResources(auth.accessToken);
  }
  const url = auth.jiraBaseUrl?.trim().replace(/\/$/, "") ?? "";
  if (!url) return [];
  return [{ id: url, url, name: url, scopes: [], avatarUrl: "" }];
}

function mapSitesPayload(sites: AtlassianResource[]) {
  return sites.map((s) => ({
    cloudId: s.id,
    url: s.url?.replace(/\/$/, "") ?? "",
    name: s.name,
  }));
}

export function createJiraSyncRouter(): Router {
  const router = Router();

  router.get("/config/sites", (_req: Request, res: Response) => {
    res.json({ sites: parseJiraSitesFromEnv() });
  });

  router.use(requireAuth);

  router.get("/sites", async (req: Request, res: Response) => {
    try {
      const auth = await resolveJiraAuthForRequest(req, req.baUser!.userId);
      const sites = await fetchJiraCloudSitesForAuth(auth);
      res.json({
        sites: mapSitesPayload(sites),
        activeCloudId: auth.kind === "oauth" ? auth.cloudId : null,
        activeSiteUrl: auth.jiraBaseUrl,
      });
    } catch (e) {
      if (isDatabaseUnreachableError(e)) {
        return res.status(503).json({ message: databaseUnreachableMessage() });
      }
      const msg = e instanceof Error ? e.message : "Failed to list Jira sites";
      res.status(400).json({ message: msg });
    }
  });

  router.put("/site", async (req: Request, res: Response) => {
    try {
      const cloudId = typeof req.body?.cloudId === "string" ? req.body.cloudId.trim() : "";
      if (!cloudId) {
        return res.status(400).json({ message: "cloudId is required." });
      }
      const auth = await resolveJiraAuthForRequest(req, req.baUser!.userId);
      if (auth.kind !== "oauth") {
        return res.status(400).json({
          message: "Switching Jira sites requires Atlassian OAuth. Connect Jira from the login gate.",
        });
      }
      const sites = await fetchAccessibleResources(auth.accessToken);
      const site = sites.find((s) => s.id === cloudId);
      if (!site) {
        return res.status(400).json({ message: "You do not have access to that Jira site." });
      }
      const siteUrl = site.url?.replace(/\/$/, "") ?? "";
      await updateUserJiraSite(req.baUser!.userId, cloudId, siteUrl);
      res.json({ cloudId, jiraSiteUrl: siteUrl, name: site.name });
    } catch (e) {
      if (isDatabaseUnreachableError(e)) {
        return res.status(503).json({ message: databaseUnreachableMessage() });
      }
      const msg = e instanceof Error ? e.message : "Failed to switch Jira site";
      res.status(400).json({ message: msg });
    }
  });

  router.get("/projects", async (req: Request, res: Response) => {
    try {
      const includeAll =
        req.query.all === "1" || req.query.all === "true" || req.query.includeAll === "1";
      const auth = await resolveJiraAuthForRequest(req, req.baUser!.userId);
      const access = await resolveExecutionAccess(req.baUser!.userId);
      const list = await listJiraProjectsForBaUser(auth, access.listOwnerFilter, {
        includeAllBrowsable: includeAll,
      });
      res.json({
        projects: list,
        jiraSiteUrl: auth.jiraBaseUrl ?? null,
        cloudId: auth.kind === "oauth" ? auth.cloudId : null,
        filteredToRecent: !includeAll,
      });
    } catch (e) {
      if (isDatabaseUnreachableError(e)) {
        return res.status(503).json({ message: databaseUnreachableMessage() });
      }
      const msg = e instanceof Error ? e.message : "Failed to list Jira projects";
      res.status(400).json({ message: msg });
    }
  });

  router.get("/epics", async (req: Request, res: Response) => {
    try {
      const projectKey =
        typeof req.query.projectKey === "string" ? req.query.projectKey.trim() : "";
      if (!projectKey) {
        return res.status(400).json({ message: "projectKey query parameter is required." });
      }
      const auth = await resolveJiraAuthForRequest(req, req.baUser!.userId);
      const epics = await listJiraEpicsForProjectWithAuth(auth, projectKey);
      res.json({
        epics,
        projectKey: projectKey.toUpperCase(),
        jiraSiteUrl: auth.jiraBaseUrl ?? null,
      });
    } catch (e) {
      if (isDatabaseUnreachableError(e)) {
        return res.status(503).json({ message: databaseUnreachableMessage() });
      }
      const msg = e instanceof Error ? e.message : "Failed to list Jira epics";
      res.status(400).json({ message: msg });
    }
  });

  router.get("/preview", async (req: Request, res: Response) => {
    try {
      const key = typeof req.query.projectKey === "string" ? req.query.projectKey : "";
      if (!key.trim()) {
        return res.status(400).json({ message: "projectKey query parameter is required." });
      }
      const auth = await resolveJiraAuthForRequest(req, req.baUser!.userId);
      const preview = await previewJiraSyncWithAuth(auth, key);
      res.json(preview);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Preview failed";
      res.status(400).json({ message: msg });
    }
  });

  router.post("/dedupe", async (req: Request, res: Response) => {
    try {
      const deleted = await dedupeJiraSyncedProjects(req.baUser!.userId);
      res.json({ deleted, message: deleted > 0 ? `Removed ${deleted} duplicate project(s).` : "No duplicates found." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Dedupe failed";
      res.status(400).json({ message: msg });
    }
  });

  router.post("/import", async (req: Request, res: Response) => {
    try {
      const jiraProjectKey =
        typeof req.body?.jiraProjectKey === "string" ? req.body.jiraProjectKey : "";
      if (!jiraProjectKey.trim()) {
        return res.status(400).json({ message: "jiraProjectKey is required in the request body." });
      }
      const auth = await resolveJiraAuthForRequest(req, req.baUser!.userId);
      const project = await syncJiraProjectIntoBaWithAuth(
        auth,
        req.baUser!.userId,
        jiraProjectKey,
        req.baUser!.email,
      );
      res.status(201).json({
        message: `Synced Jira project ${jiraProjectKey.trim().toUpperCase()} into BA.`,
        project,
        stats: {
          epicCount: project.epics?.length ?? 0,
          storyCount: project.stories?.length ?? 0,
        },
      });
    } catch (e) {
      if (isDatabaseUnreachableError(e)) {
        return res.status(503).json({ message: databaseUnreachableMessage() });
      }
      const msg = e instanceof Error ? e.message : "Jira sync failed";
      console.error("[jira-sync] import error:", e);
      res.status(400).json({ message: msg });
    }
  });

  return router;
}
