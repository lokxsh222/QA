import { randomUUID } from "crypto";
import { readFile, writeFile, mkdir } from "fs/promises";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import type { Project, InsertProject } from "@shared/schema";
import { deriveProjectLifecycleStatus } from "@shared/schema";
import { db } from "./db";
import { DatabaseStorage } from "./databaseStorage";

/** Optional flags for `DatabaseStorage.updateProject` (ignored by file/memory backends). */
export type UpdateProjectOptions = {
  recordEditHistory?: boolean;
  /** Source of the edit: "manual" for user inline edits, "ai" for AI refine/regenerate actions. */
  editSource?: "manual" | "ai";
  editHistoryFields?: string[];
  editedBy?: string;
};

export interface IStorage {
  createProject(data: InsertProject): Promise<Project>;
  getProject(id: string): Promise<Project | undefined>;
  listProjects(): Promise<Project[]>;
  updateProject(
    id: string,
    data: Partial<Project>,
    options?: UpdateProjectOptions
  ): Promise<Project | undefined>;
  deleteProject(id: string): Promise<boolean>;
}

/** Revive project from JSON (e.g. createdAt string -> Date) */
function revive(raw: any): Project {
  const projectPublished = raw.projectPublished ? new Date(raw.projectPublished) : raw.projectPublished ?? null;
  const pipelineStatus = raw.pipelineStatus ?? "idle";
  return {
    ...raw,
    createdAt: raw.createdAt ? new Date(raw.createdAt) : new Date(),
    projectPublished,
    projectStatus: deriveProjectLifecycleStatus({ projectPublished, pipelineStatus }),
    usGovernance: raw.usGovernance ?? null,
    uiPrompt: raw.uiPrompt ?? null,
  };
}

/** Default path: data/projects.json relative to project root. Uses module path so it works regardless of process.cwd(). */
const getDefaultPath = (): string => {
  try {
    if (typeof import.meta !== "undefined" && import.meta.url) {
      const __dirname = dirname(fileURLToPath(import.meta.url));
      return resolve(__dirname, "..", "data", "projects.json");
    }
  } catch {}
  return resolve(process.cwd(), "data", "projects.json");
};

/**
 * File-backed storage — projects persist across server restarts.
 * Uses path relative to this module so it works regardless of process.cwd().
 */
export class FileStorage implements IStorage {
  private store = new Map<string, Project>();
  private readonly filePath: string;
  private readonly dataDir: string;
  private lock: Promise<void> = Promise.resolve();

  constructor(filePath?: string) {
    this.filePath = filePath ?? getDefaultPath();
    this.dataDir = dirname(this.filePath);
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.lock;
    let release!: () => void;
    this.lock = new Promise((r) => (release = r));
    try {
      await prev;
      return await fn();
    } finally {
      release();
    }
  }

  private async load(): Promise<void> {
    try {
      await mkdir(this.dataDir, { recursive: true });
    } catch {}
    try {
      const raw = await readFile(this.filePath, "utf-8");
      const arr: any[] = JSON.parse(raw);
      this.store.clear();
      for (const p of arr) if (p?.id) this.store.set(p.id, revive(p));
    } catch {
      // File missing or invalid — start with empty store
    }
  }

  private async save(): Promise<void> {
    const arr = Array.from(this.store.values()).map((p) => ({
      ...p,
      createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : p.createdAt,
    }));
    await mkdir(this.dataDir, { recursive: true }).catch(() => {});
    await writeFile(this.filePath, JSON.stringify(arr, null, 2), "utf-8");
  }

  async createProject(data: InsertProject): Promise<Project> {
    return this.withLock(async () => {
      await this.load();
      const id = randomUUID();
      const project: Project = {
        id,
        name: data.name,
        domain: data.domain,
        platform: data.platform,
        description: data.description,
        createdBy: data.createdBy?.trim() ?? null,
        attachments: data.attachments ?? [],
        currentStep: 1,
        prdSections: null,
        capabilities: null,
        epics: null,
        stories: null,
        usGovernance: null,
        jiraPayload: null,
        extractedText: "",
        uiPrompt: null,
        projectPublished: null,
        userFeedbackRating: null,
        userFeedbackComment: null,
        pipelineStatus: "idle",
        projectStatus: "draft",
        config:
          data.config ?? {
            grounded: true,
            feStoriesOnly: false,
            autoGenerateAssets: true,
            generateUiPrompt: false,
          },
        createdAt: new Date(),
      };
      this.store.set(id, project);
      await this.save();
      return project;
    });
  }

  async getProject(id: string): Promise<Project | undefined> {
    return this.withLock(async () => {
      await this.load();
      return this.store.get(id);
    });
  }

  async listProjects(): Promise<Project[]> {
    return this.withLock(async () => {
      await this.load();
      return Array.from(this.store.values()).sort(
        (a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0)
      );
    });
  }

  async updateProject(
    id: string,
    data: Partial<Project>,
    _options?: UpdateProjectOptions
  ): Promise<Project | undefined> {
    return this.withLock(async () => {
      await this.load();
      const existing = this.store.get(id);
      if (!existing) return undefined;
      const updated = { ...existing, ...data };
      updated.projectStatus = deriveProjectLifecycleStatus({
        projectPublished: updated.projectPublished,
        pipelineStatus: updated.pipelineStatus,
      });
      this.store.set(id, updated);
      await this.save();
      return updated;
    });
  }

  async deleteProject(id: string): Promise<boolean> {
    return this.withLock(async () => {
      await this.load();
      const ok = this.store.delete(id);
      if (ok) await this.save();
      return ok;
    });
  }
}

/**
 * In-memory storage — data is lost when the server process exits.
 */
export class MemoryStorage implements IStorage {
  private store = new Map<string, Project>();

  async createProject(data: InsertProject): Promise<Project> {
    const id = randomUUID();
    const project: Project = {
      id,
      name: data.name,
      domain: data.domain,
      platform: data.platform,
      description: data.description,
      createdBy: data.createdBy?.trim() ?? null,
      attachments: data.attachments ?? [],
      currentStep: 1,
      prdSections: null,
      capabilities: null,
      epics: null,
      stories: null,
      usGovernance: null,
      jiraPayload: null,
      extractedText: "",
      uiPrompt: null,
      projectPublished: null,
      userFeedbackRating: null,
      userFeedbackComment: null,
      pipelineStatus: "idle",
      projectStatus: "draft",
      config:
        data.config ?? {
          grounded: true,
          feStoriesOnly: false,
          autoGenerateAssets: true,
          generateUiPrompt: false,
        },
      createdAt: new Date(),
    };
    this.store.set(id, project);
    return project;
  }

  async getProject(id: string): Promise<Project | undefined> {
    return this.store.get(id);
  }

  async listProjects(): Promise<Project[]> {
    return Array.from(this.store.values()).sort(
      (a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0)
    );
  }

  async updateProject(
    id: string,
    data: Partial<Project>,
    _options?: UpdateProjectOptions
  ): Promise<Project | undefined> {
    const existing = this.store.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...data };
    updated.projectStatus = deriveProjectLifecycleStatus({
      projectPublished: updated.projectPublished,
      pipelineStatus: updated.pipelineStatus,
    });
    this.store.set(id, updated);
    return updated;
  }

  async deleteProject(id: string): Promise<boolean> {
    return this.store.delete(id);
  }
}

/** File-backed by default; PostgreSQL (Option B) when `DATABASE_URL` is set. */
export const storage: IStorage =
  db !== null ? new DatabaseStorage() : new FileStorage();
