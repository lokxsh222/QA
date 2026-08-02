import { eq, desc, asc, inArray } from "drizzle-orm";
import { db } from "./db";
import type {
  Project,
  InsertProject,
  PrdSection,
  Capability,
  Epic,
  UserStory,
  AcceptanceCriteria,
  JiraIdMaps,
  UsGovernance,
} from "@shared/schema";
import {
  projects,
  prdTable,
  capabilitiesTable,
  epicsTable,
  userStoryTable,
  acceptanceCriteriaTable,
  jiraMappingsTable,
  usGovernanceTable,
  editHistoryTable,
  deriveProjectLifecycleStatus,
} from "@shared/schema";
import type { IStorage, UpdateProjectOptions } from "./storage";
import { capabilitiesFromEpics } from "./agentClient";

function defaultConfig(data: InsertProject): InsertProject["config"] {
  return (
    data.config ?? {
      grounded: true,
      feStoriesOnly: false,
      autoGenerateAssets: true,
      generateUiPrompt: false,
    }
  );
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" && !Number.isNaN(v)) return v;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

function normalizeAc(ac: string | AcceptanceCriteria, idx: number): AcceptanceCriteria {
  if (typeof ac === "string") {
    return {
      id: `ac-str-${idx}`,
      title: ac,
      type: "positive",
      given: "",
      when: "",
      then: "",
    };
  }
  return {
    id: ac.id || `ac-${idx}`,
    title: ac.title,
    type: ac.type,
    given: ac.given,
    when: ac.when,
    then: ac.then,
  };
}

const PRD_CREATED_BY_FALLBACK = "phtnai-agent";

/**
 * Capability rows for `capabilities_table`: use explicit PRD capabilities only if well-formed;
 * otherwise derive from epics (same shape as decomposition agent fallback).
 */
function capabilitiesToPersistForProject(p: Project): Capability[] {
  const raw = p.capabilities;
  if (Array.isArray(raw) && raw.length > 0) {
    const ok = raw.every(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        (typeof (item as Capability).name === "string" || typeof (item as Capability).id === "string")
    );
    if (ok) return raw as Capability[];
  }
  if (p.epics && p.epics.length > 0) return capabilitiesFromEpics(p.epics);
  return [];
}

function emptyJiraMaps(): JiraIdMaps {
  return { stories: {}, epics: {} };
}

function mergeJiraMaps(a?: JiraIdMaps | null, b?: JiraIdMaps | null): JiraIdMaps | undefined {
  if (!a && !b) return undefined;
  return {
    stories: { ...(a?.stories ?? {}), ...(b?.stories ?? {}) },
    epics: { ...(a?.epics ?? {}), ...(b?.epics ?? {}) },
  };
}

const EDIT_HISTORY_TEXT_MAX = 14_000;

function jsonForHistoryCompare(v: unknown): string {
  try {
    return JSON.stringify(v, (_key, val) => {
      if (val instanceof Date) return val.toISOString();
      return val;
    });
  } catch {
    return String(v);
  }
}

function editHistoryFieldChanged(a: unknown, b: unknown): boolean {
  try {
    return jsonForHistoryCompare(a) !== jsonForHistoryCompare(b);
  } catch {
    return a !== b;
  }
}

function summarizeForEditHistoryColumn(key: string, v: unknown): string {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) {
    const n = v.length;
    if (key === "prdSections") return `prdSections[count=${n}]`;
    if (key === "epics") return `epics[count=${n}]`;
    if (key === "stories") return `stories[count=${n}]`;
    if (key === "capabilities") return `capabilities[count=${n}]`;
    if (key === "attachments") return `attachments[count=${n}]`;
    return `array[length=${n}]`;
  }
  if (typeof v === "object") {
    const s = jsonForHistoryCompare(v);
    if (s.length > EDIT_HISTORY_TEXT_MAX) {
      return s.slice(0, EDIT_HISTORY_TEXT_MAX) + `… (+${s.length - EDIT_HISTORY_TEXT_MAX} chars)`;
    }
    return s;
  }
  return String(v);
}

function truncateEditHistoryText(s: string): string {
  if (s.length <= EDIT_HISTORY_TEXT_MAX) return s;
  return s.slice(0, EDIT_HISTORY_TEXT_MAX) + `… [truncated ${s.length - EDIT_HISTORY_TEXT_MAX} chars]`;
}

function usGovernanceFromRow(
  row: typeof usGovernanceTable.$inferSelect | undefined
): UsGovernance | null {
  if (!row) return null;
  const hasMetrics =
    row.overallScore != null ||
    row.passThreshold != null ||
    row.prdEpicCoverage != null ||
    row.acQuality != null ||
    row.investScore != null ||
    row.clarityScore != null;
  if (!hasMetrics) return null;
  return {
    overallScore: row.overallScore ?? 0,
    passThreshold: row.passThreshold ?? 70,
    subMetrics: {
      prdEpicCoverage: row.prdEpicCoverage ?? 0,
      acQuality: row.acQuality ?? 0,
      investScore: row.investScore ?? 0,
      clarityScore: row.clarityScore ?? 0,
    },
  };
}

export class DatabaseStorage implements IStorage {
  private requireDb() {
    if (!db) throw new Error("DatabaseStorage requires DATABASE_URL and initialized db");
    return db;
  }

  async createProject(data: InsertProject): Promise<Project> {
    const d = this.requireDb();
    const cfg = defaultConfig(data);
    const createdBy = data.createdBy?.trim() || null;
    const [row] = await d
      .insert(projects)
      .values({
        projectName: data.name,
        projectDomain: data.domain,
        projectPlatform: data.platform,
        projectDescription: data.description,
        projectCreatedBy: createdBy,
        attachments: data.attachments ?? [],
        currentStep: 1,
        config: cfg,
        extractedText: "",
        pipelineStatus: "idle",
        projectStatus: "draft",
        uiPrompt: null,
        jiraPayload: null,
        qualityData: null,
        ingestionStats: null,
        jiraIdMaps: null,
      })
      .returning();

    if (!row) throw new Error("Failed to create project");

    const pid = row.projectId;
    await d.insert(prdTable).values({
      projectId: pid,
      prdVersion: 1,
      prdContent: null,
      prdQualityScore: null,
      prdEditCount: 0,
      prdCreatedBy: createdBy || PRD_CREATED_BY_FALLBACK,
    });
    await d.insert(usGovernanceTable).values({
      projectId: pid,
      overallScore: null,
      passThreshold: null,
      prdEpicCoverage: null,
      acQuality: null,
      investScore: null,
      clarityScore: null,
    });

    const p = await this.getProject(pid);
    if (!p) throw new Error("Failed to hydrate new project");
    return p;
  }

  async getProject(id: string): Promise<Project | undefined> {
    const d = this.requireDb();
    const [row] = await d.select().from(projects).where(eq(projects.projectId, id)).limit(1);
    if (!row) return undefined;
    return this.hydrateRow(d, row);
  }

  async listProjects(): Promise<Project[]> {
    const d = this.requireDb();

    // Run both queries in parallel — they are independent.
    // The projects query uses an explicit column projection to exclude heavy
    // blob columns (extractedText, attachments, uiPrompt, jiraPayload) which
    // are not needed by list cards and were causing query_timeout on Azure.
    const [rows] = await Promise.all([
      d
        .select({
          projectId:            projects.projectId,
          projectName:          projects.projectName,
          projectDomain:        projects.projectDomain,
          projectPlatform:      projects.projectPlatform,
          projectDescription:   projects.projectDescription,
          projectCreatedBy:     projects.projectCreatedBy,
          projectCreatedAt:     projects.projectCreatedAt,
          projectStatus:        projects.projectStatus,
          projectPublished:     projects.projectPublished,
          userFeedbackRating:   projects.userFeedbackRating,
          userFeedbackComment:  projects.userFeedbackComment,
          currentStep:          projects.currentStep,
          config:               projects.config,
          pipelineStatus:       projects.pipelineStatus,
          qualityData:          projects.qualityData,
          ingestionStats:       projects.ingestionStats,
          jiraIdMaps:           projects.jiraIdMaps,
        })
        .from(projects)
        .orderBy(asc(projects.projectCreatedAt)),
    ]);

    return rows.map((row) => this.projectRowToListPayload(row));
  }

  /** List view: one row read from `projects` (no full PRD/epic/story hydrate per row).
   *  Heavy blob columns (extractedText, attachments, uiPrompt, jiraPayload) are NOT selected
   *  by listProjects() so they are always returned as null/[] here. */
  private projectRowToListPayload(
    row: Omit<typeof projects.$inferSelect, 'attachments' | 'extractedText' | 'uiPrompt' | 'jiraPayload'>,
  ): Project {
    const expectedProjectStatus = deriveProjectLifecycleStatus({
      projectPublished: row.projectPublished,
      pipelineStatus: row.pipelineStatus,
    });
    const qualityData = row.qualityData;
    return {
      id: row.projectId,
      name: row.projectName,
      domain: row.projectDomain,
      platform: row.projectPlatform,
      description: row.projectDescription,
      createdBy: row.projectCreatedBy ?? null,
      attachments: [],           // not fetched in list query — full data available via getProject()
      currentStep: row.currentStep,
      prdSections: null,
      capabilities: null,
      epics: null,
      stories: null,
      usGovernance: null,
      jiraPayload: null,          // not fetched in list query
      extractedText: null,        // not fetched in list query
      uiPrompt: null,             // not fetched in list query
      pipelineStatus: row.pipelineStatus,
      projectStatus: expectedProjectStatus,
      projectPublished: row.projectPublished ?? null,
      userFeedbackRating: row.userFeedbackRating ?? null,
      userFeedbackComment: row.userFeedbackComment ?? null,
      config: row.config ?? { grounded: true, feStoriesOnly: false },
      createdAt: row.projectCreatedAt ?? null,
      qualityData: qualityData ?? undefined,
      ingestionStats: row.ingestionStats ?? undefined,
      jiraIdMaps: row.jiraIdMaps ?? undefined,
    };
  }

  async updateProject(
    id: string,
    data: Partial<Project>,
    options?: UpdateProjectOptions
  ): Promise<Project | undefined> {
    const d = this.requireDb();
    const current = await this.getProject(id);
    if (!current) return undefined;

    const incoming = data as Partial<Project> & {
      qualityData?: unknown;
      ingestionStats?: unknown;
      jiraIdMaps?: JiraIdMaps;
    };

    const merged: Project = {
      ...current,
      ...incoming,
    };

    if (incoming.jiraIdMaps !== undefined) {
      merged.jiraIdMaps = mergeJiraMaps(current.jiraIdMaps, incoming.jiraIdMaps) ?? incoming.jiraIdMaps;
    }

    await this.persistFullProject(id, merged);
    if (options?.recordEditHistory === true) {
      await this.recordProjectEditHistory(d, id, incoming, current, merged, options);
    }
    return this.getProject(id);
  }

  /** Pipeline-only status update — avoids full hydrate/persist (scope creep baseline). */
  async patchProjectPipelineStatus(projectId: string, pipelineStatus: string): Promise<void> {
    const d = this.requireDb();
    await d
      .update(projects)
      .set({ pipelineStatus })
      .where(eq(projects.projectId, projectId));
  }

  /**
   * Persist analyze-prd outputs without rewriting epics/stories/capabilities.
   * Scope creep sessions clone a large baseline — full persistFullProject often hit query_timeout.
   */
  async saveAnalyzePrdResults(
    projectId: string,
    data: {
      prdSections: PrdSection[];
      qualityData: unknown;
      ingestionStats: unknown;
      extractedText: string;
      currentStep: number;
      pipelineStatus: string;
      createdBy?: string;
      uiPrompt?: string | null;
      config?: Project["config"];
      description?: string;
      attachments?: Project["attachments"];
    },
  ): Promise<void> {
    const d = this.requireDb();
    await d.transaction(async (tx) => {
      const rowPatch: Record<string, unknown> = {
        extractedText: data.extractedText,
        qualityData: data.qualityData,
        ingestionStats: data.ingestionStats,
        currentStep: data.currentStep,
        pipelineStatus: data.pipelineStatus,
      };
      if (data.createdBy?.trim()) rowPatch.projectCreatedBy = data.createdBy.trim().slice(0, 512);
      if (data.uiPrompt !== undefined) rowPatch.uiPrompt = data.uiPrompt;
      if (data.config) rowPatch.config = data.config;
      if (data.description !== undefined) rowPatch.projectDescription = data.description;
      if (data.attachments) rowPatch.attachments = data.attachments;

      await tx.update(projects).set(rowPatch).where(eq(projects.projectId, projectId));

      const [existing] = await tx
        .select({
          prdId: prdTable.prdId,
          prdCreatedBy: prdTable.prdCreatedBy,
        })
        .from(prdTable)
        .where(eq(prdTable.projectId, projectId))
        .orderBy(desc(prdTable.prdVersion))
        .limit(1);

      const qScore =
        data.qualityData &&
        typeof (data.qualityData as { qualityScore?: number }).qualityScore === "number"
          ? String((data.qualityData as { qualityScore: number }).qualityScore)
          : null;
      const prdAuthor = (
        data.createdBy?.trim() ||
        existing?.prdCreatedBy ||
        PRD_CREATED_BY_FALLBACK
      ).slice(0, 512);

      if (existing?.prdId) {
        await tx
          .update(prdTable)
          .set({
            prdContent: data.prdSections,
            prdQualityScore: qScore,
            prdCreatedBy: prdAuthor,
          })
          .where(eq(prdTable.prdId, existing.prdId));
      } else {
        await tx.insert(prdTable).values({
          projectId,
          prdVersion: 1,
          prdContent: data.prdSections,
          prdQualityScore: qScore,
          prdEditCount: 0,
          prdCreatedBy: prdAuthor,
        });
      }
    });
  }

  async deleteProject(id: string): Promise<boolean> {
    const d = this.requireDb();
    const res = await d.delete(projects).where(eq(projects.projectId, id)).returning({ id: projects.projectId });
    return res.length > 0;
  }

  /** Append field-level audit rows (only when `updateProject(..., { recordEditHistory: true })`). */
  private async recordProjectEditHistory(
    d: NonNullable<typeof db>,
    projectId: string,
    incoming: Record<string, unknown>,
    current: Project,
    merged: Project,
    options?: UpdateProjectOptions,
  ): Promise<void> {
    const editedBy =
      options?.editedBy?.trim() ||
      (options?.editSource === "ai" ? "ai" : "") ||
      (typeof merged.createdBy === "string" && merged.createdBy.trim()) ||
      (typeof current.createdBy === "string" && current.createdBy.trim()) ||
      "system";

    const skipKeys = new Set(["id", "createdBy"]);
    const keysToScan =
      options?.editHistoryFields?.length && options.editHistoryFields.length > 0
        ? options.editHistoryFields.filter((k) => k in incoming)
        : Object.keys(incoming);

    const rows: {
      projectId: string;
      entityType: string;
      entityId: string;
      fieldName: string;
      oldValue: string | null;
      newValue: string | null;
      editedBy: string;
      editSource: string | null;
    }[] = [];

    const curRec = current as unknown as Record<string, unknown>;
    const mergedRec = merged as unknown as Record<string, unknown>;
    for (const key of keysToScan) {
      if (skipKeys.has(key)) continue;
      const oldV = curRec[key];
      const newV = mergedRec[key];
      if (!editHistoryFieldChanged(oldV, newV)) continue;
      rows.push({
        projectId,
        entityType: "project",
        entityId: projectId,
        fieldName: key,
        oldValue: truncateEditHistoryText(summarizeForEditHistoryColumn(key, oldV)),
        newValue: truncateEditHistoryText(summarizeForEditHistoryColumn(key, newV)),
        editedBy,
        editSource: options?.editSource ?? null,
      });
    }

    if (rows.length === 0) return;
    try {
      await d.insert(editHistoryTable).values(rows);
    } catch (e) {
      console.warn("[DatabaseStorage] edit_history insert failed:", e);
    }
  }

  private async hydrateRow(d: NonNullable<typeof db>, row: typeof projects.$inferSelect): Promise<Project> {
    const pid = row.projectId;

    const expectedProjectStatus = deriveProjectLifecycleStatus({
      projectPublished: row.projectPublished,
      pipelineStatus: row.pipelineStatus,
    });
    if ((row.projectStatus ?? "draft") !== expectedProjectStatus) {
      await d
        .update(projects)
        .set({ projectStatus: expectedProjectStatus })
        .where(eq(projects.projectId, pid));
    }

    // ── Batch 1: all independent top-level queries in parallel ──────────────
    const [prdRows, epicRows, capRows, storyRows, ugRows] = await Promise.all([
      d.select().from(prdTable).where(eq(prdTable.projectId, pid)).orderBy(desc(prdTable.prdVersion)).limit(1),
      d.select().from(epicsTable).where(eq(epicsTable.projectId, pid)),
      d.select().from(capabilitiesTable).where(eq(capabilitiesTable.projectId, pid)),
      d.select({ story: userStoryTable, epicLegacyId: epicsTable.legacyEpicId })
        .from(userStoryTable)
        .innerJoin(epicsTable, eq(userStoryTable.epicId, epicsTable.epicId))
        .where(eq(epicsTable.projectId, pid)),
      d.select().from(usGovernanceTable).where(eq(usGovernanceTable.projectId, pid)).limit(1),
    ]);

    const prdRow = prdRows[0];
    const prdSections: PrdSection[] | null = prdRow?.prdContent ?? null;
    const qualityFromPrd = prdRow?.prdQualityScore != null ? num(prdRow.prdQualityScore) : null;

    const epics: Epic[] | null =
      epicRows.length > 0
        ? epicRows.map((e) => ({
            id: e.legacyEpicId || e.epicId,
            name: e.epicTitle,
            epic_definition: e.epicDescription ?? undefined,
            priority: (e.epicPriority as Epic["priority"]) || "Medium",
            features: e.epicFeatures ?? [],
            estimatedStories: undefined,
          }))
        : null;

    let capabilities: Capability[] | null =
      capRows.length > 0
        ? capRows.map((c) => ({
            id: c.legacyCapId || c.capId,
            name: c.capName,
            risk: c.capRisk ?? "",
            reqCount: c.capReqCount ?? 0,
          }))
        : null;
    if ((!capabilities || capabilities.length === 0) && epics && epics.length > 0) {
      capabilities = capabilitiesFromEpics(epics);
    }

    // ── Batch 2: all acceptance criteria for all stories in ONE query ────────
    const allStoryIds = storyRows.map((r) => r.story.usId);
    const allAcRows = allStoryIds.length > 0
      ? await d.select().from(acceptanceCriteriaTable).where(inArray(acceptanceCriteriaTable.usId, allStoryIds))
      : [];

    // Group ACs by story id for O(1) lookup
    const acByStory = new Map<string, typeof acceptanceCriteriaTable.$inferSelect[]>();
    for (const a of allAcRows) {
      const list = acByStory.get(a.usId) ?? [];
      list.push(a);
      acByStory.set(a.usId, list);
    }

    // Build epic id → legacy id map for story epicId field
    const epicLegacyById = new Map<string, string>();
    for (const er of epicRows) epicLegacyById.set(er.epicId, er.legacyEpicId || er.epicId);

    const stories: UserStory[] = storyRows.map(({ story: sr, epicLegacyId }) => {
      const acRowsForStory = acByStory.get(sr.usId) ?? [];
      const ac: (string | AcceptanceCriteria)[] = acRowsForStory.map((a) => ({
        id: a.legacyAcId || a.acId,
        title: a.acTitle,
        type: (a.acType as AcceptanceCriteria["type"]) || "positive",
        given: a.acGiven ?? "",
        when: a.acWhen ?? "",
        then: a.acThen ?? "",
      }));
      return {
        id: sr.legacyStoryId || sr.usId,
        epicId: epicLegacyId || epicLegacyById.get(sr.epicId) || sr.epicId,
        title: sr.usTitle,
        asA: sr.usAsA ?? "",
        iWant: sr.usIWant ?? "",
        soThat: sr.usSoThat ?? "",
        ac,
        confidence: num(sr.usConfidence) ?? 0,
        quality: num(sr.usQualityScore) ?? 0,
        type: (sr.storyType as UserStory["type"]) || undefined,
      };
    });

    const [ugRow] = ugRows;
    const usGovernance = usGovernanceFromRow(ugRow);

    let qualityData = row.qualityData;
    if (qualityFromPrd !== null && qualityData == null) {
      qualityData = { qualityScore: qualityFromPrd };
    }

    const jiraIdMapsStored = row.jiraIdMaps ?? undefined;
    const jiraIdMapsFromRows = await this.buildJiraMapsFromTable(d, pid);
    const jiraIdMaps = mergeJiraMaps(jiraIdMapsStored ?? emptyJiraMaps(), jiraIdMapsFromRows);

    const base: Project = {
      id: row.projectId,
      name: row.projectName,
      domain: row.projectDomain,
      platform: row.projectPlatform,
      description: row.projectDescription,
      createdBy: row.projectCreatedBy ?? null,
      attachments: row.attachments ?? [],
      currentStep: row.currentStep,
      prdSections,
      capabilities,
      epics,
      stories: stories.length ? stories : null,
      usGovernance,
      jiraPayload: row.jiraPayload ?? null,
      extractedText: row.extractedText ?? null,
      uiPrompt: row.uiPrompt ?? null,
      pipelineStatus: row.pipelineStatus,
      projectStatus: expectedProjectStatus,
      projectPublished: row.projectPublished ?? null,
      userFeedbackRating: row.userFeedbackRating ?? null,
      userFeedbackComment: row.userFeedbackComment ?? null,
      config: row.config ?? { grounded: true, feStoriesOnly: false },
      createdAt: row.projectCreatedAt ?? null,
      qualityData: qualityData ?? undefined,
      ingestionStats: row.ingestionStats ?? undefined,
      jiraIdMaps,
    };

    return base;
  }

  private async buildJiraMapsFromTable(d: NonNullable<typeof db>, projectId: string): Promise<JiraIdMaps> {
    const maps = emptyJiraMaps();
    const rows = await d.select().from(jiraMappingsTable).where(eq(jiraMappingsTable.projectId, projectId));
    for (const r of rows) {
      let extId: string | undefined;
      if (r.entityType === "us") {
        const ur = await d
          .select()
          .from(userStoryTable)
          .where(eq(userStoryTable.usId, r.internalId))
          .limit(1);
        extId = ur[0]?.legacyStoryId || ur[0]?.usId || undefined;
      } else if (r.entityType === "epic") {
        const er = await d
          .select()
          .from(epicsTable)
          .where(eq(epicsTable.epicId, r.internalId))
          .limit(1);
        extId = er[0]?.legacyEpicId || er[0]?.epicId || undefined;
      }
      if (!extId) continue;
      if (r.entityType === "us") maps.stories[extId] = r.jiraId;
      else if (r.entityType === "epic") maps.epics[extId] = r.jiraId;
    }
    return maps;
  }

  private async persistFullProject(projectId: string, p: Project): Promise<void> {
    const d = this.requireDb();
    await d.transaction(async (tx) => {
      await tx
        .update(projects)
        .set({
          projectName: p.name,
          projectDomain: p.domain,
          projectPlatform: p.platform,
          projectDescription: p.description,
          projectCreatedBy: p.createdBy ?? null,
          attachments: p.attachments ?? [],
          currentStep: p.currentStep,
          config: p.config,
          extractedText: p.extractedText ?? null,
          pipelineStatus: p.pipelineStatus,
          projectStatus: deriveProjectLifecycleStatus({
            projectPublished: p.projectPublished,
            pipelineStatus: p.pipelineStatus,
          }),
          projectPublished: p.projectPublished ?? null,
          userFeedbackRating: p.userFeedbackRating ?? null,
          userFeedbackComment: p.userFeedbackComment ?? null,
          uiPrompt: p.uiPrompt ?? null,
          jiraPayload: p.jiraPayload ?? null,
          qualityData: p.qualityData ?? null,
          ingestionStats: p.ingestionStats ?? null,
          jiraIdMaps: p.jiraIdMaps ?? null,
        })
        .where(eq(projects.projectId, projectId));

      await tx.delete(prdTable).where(eq(prdTable.projectId, projectId));
      const qScore =
        p.qualityData && typeof (p.qualityData as { qualityScore?: number }).qualityScore === "number"
          ? String((p.qualityData as { qualityScore: number }).qualityScore)
          : null;
      const prdAuthor = (p.createdBy?.trim() || PRD_CREATED_BY_FALLBACK).slice(0, 512);
      const [insertedPrd] = await tx
        .insert(prdTable)
        .values({
          projectId,
          prdVersion: 1,
          prdContent: p.prdSections,
          prdQualityScore: qScore,
          prdEditCount: 0,
          prdCreatedBy: prdAuthor,
        })
        .returning({ prdId: prdTable.prdId });
      const prdIdForEpics = insertedPrd?.prdId ?? null;

      await tx.delete(capabilitiesTable).where(eq(capabilitiesTable.projectId, projectId));
      const capabilitiesToPersist = capabilitiesToPersistForProject(p);
      if (capabilitiesToPersist.length) {
        for (const c of capabilitiesToPersist) {
          await tx.insert(capabilitiesTable).values({
            projectId,
            legacyCapId: c.id ?? null,
            capName:
              typeof c.name === "string" && c.name.trim().length > 0 ? c.name : "Capability",
            capRisk:
              c.risk != null && String(c.risk).trim().length > 0 ? String(c.risk) : "Medium",
            capReqCount:
              typeof c.reqCount === "number" && Number.isFinite(c.reqCount)
                ? Math.max(0, Math.round(c.reqCount))
                : 0,
          });
        }
      }

      await tx.delete(epicsTable).where(eq(epicsTable.projectId, projectId));

      const epicUuidByLegacy = new Map<string, string>();

      if (p.epics?.length) {
        for (const epic of p.epics) {
          const [ins] = await tx
            .insert(epicsTable)
            .values({
              projectId,
              prdId: prdIdForEpics,
              legacyEpicId: epic.id,
              epicTitle: epic.name,
              epicDescription: epic.epic_definition ?? null,
              epicPriority: epic.priority,
              epicFeatures: epic.features,
            })
            .returning({ epicId: epicsTable.epicId });
          if (ins) epicUuidByLegacy.set(epic.id, ins.epicId);
        }
      }

      const storyUuidByLegacy = new Map<string, string>();

      if (p.stories?.length) {
        for (const story of p.stories) {
          const epicUuid = epicUuidByLegacy.get(story.epicId);
          if (!epicUuid) continue;

          const [sr] = await tx
            .insert(userStoryTable)
            .values({
              projectId,
              epicId: epicUuid,
              legacyStoryId: story.id,
              usTitle: story.title,
              usAsA: story.asA,
              usIWant: story.iWant,
              usSoThat: story.soThat,
              usQualityScore: String(story.quality),
              usConfidence: String(story.confidence),
              usJiraId: p.jiraIdMaps?.stories?.[story.id] ?? null,
              storyType: story.type ?? null,
            })
            .returning({ usId: userStoryTable.usId });
          if (!sr) continue;
          storyUuidByLegacy.set(story.id, sr.usId);
          storyUuidByLegacy.set(sr.usId, sr.usId);

          for (let idx = 0; idx < story.ac.length; idx++) {
            const acObj = normalizeAc(story.ac[idx], idx);
            await tx.insert(acceptanceCriteriaTable).values({
              projectId,
              usId: sr.usId,
              legacyAcId: acObj.id,
              acTitle: acObj.title,
              acType: acObj.type,
              acGiven: acObj.given,
              acWhen: acObj.when,
              acThen: acObj.then,
            });
          }
          if (story.ac.length === 0) {
            await tx.insert(acceptanceCriteriaTable).values({
              projectId,
              usId: sr.usId,
              legacyAcId: "AC-01",
              acTitle: "Acceptance criteria (inferred)",
              acType: "positive",
              acGiven: "",
              acWhen: "",
              acThen: "",
            });
          }
        }
      }

      await tx.delete(usGovernanceTable).where(eq(usGovernanceTable.projectId, projectId));
      const ug = p.usGovernance;
      await tx.insert(usGovernanceTable).values({
        projectId,
        overallScore: ug?.overallScore ?? null,
        passThreshold: ug?.passThreshold ?? null,
        prdEpicCoverage: ug?.subMetrics?.prdEpicCoverage ?? null,
        acQuality: ug?.subMetrics?.acQuality ?? null,
        investScore: ug?.subMetrics?.investScore ?? null,
        clarityScore: ug?.subMetrics?.clarityScore ?? null,
      });

      await tx.delete(jiraMappingsTable).where(eq(jiraMappingsTable.projectId, projectId));
      if (p.jiraIdMaps) {
        const insertMap = async (rec: Record<string, string>, entityType: "us" | "epic", lookup: Map<string, string>) => {
          for (const [legacy, jiraId] of Object.entries(rec)) {
            const internalId = lookup.get(legacy);
            if (!internalId) continue;
            await tx.insert(jiraMappingsTable).values({
              projectId,
              internalId,
              entityType,
              jiraId,
              jiraUrl: null,
            });
          }
        };
        await insertMap(p.jiraIdMaps.stories ?? {}, "us", storyUuidByLegacy);
        await insertMap(p.jiraIdMaps.epics ?? {}, "epic", epicUuidByLegacy);
      }
    });
  }
}
