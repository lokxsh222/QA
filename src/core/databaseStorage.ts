import { and, eq, desc, asc, inArray, sql, or, isNull, count } from "drizzle-orm";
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
  JiraPayload,
  CodeWorkspace,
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
  scopeCreepSessions,
  jiraSyncHistory,
  scopeCreepJiraSnapshot,
  incrementalPrdSections,
} from "@shared/schema";
import { defaultLegacyJiraSiteUrl, normalizeJiraSiteUrl } from "./jiraSite";
import type { IStorage, UpdateProjectOptions } from "./storage";
import { capabilitiesFromEpics } from "../clients/agentClient";
import { migrateLegacyPrdHldSplit } from "./codeContext";

function defaultConfig(data: InsertProject): InsertProject["config"] {
  return (
    data.config ?? {
      grounded: true,
      feStoriesOnly: false,
      autoGenerateAssets: true,
      generateUiPrompt: false,
      codeAwareWorkflow: false,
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
    findings: Array.isArray(row.findings) ? (row.findings as UsGovernance['findings']) : undefined,
    violationSummary: row.violationSummary != null ? (row.violationSummary as UsGovernance['violationSummary']) : undefined,
    totalStoryCount: row.totalStoryCount ?? undefined,
  };
}

/** Text from new scope-creep uploads (session blob vs parent baseline). */
function computeScopeCreepIncrementalExtractedText(
  currentText: string | null | undefined,
  baselineText: string | null | undefined,
): string {
  const current = (currentText ?? "").trim();
  const baseline = (baselineText ?? "").trim();
  if (!current) return "";
  if (!baseline) return current;
  if (current === baseline) return "";
  if (current.startsWith(baseline)) return current.slice(baseline.length).trim();
  return current;
}

export class DatabaseStorage implements IStorage {
  private requireDb() {
    if (!db) throw new Error("DatabaseStorage requires DATABASE_URL and initialized db");
    return db;
  }

  async createProject(data: InsertProject, ownerUserId?: string): Promise<Project> {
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
        ownerUserId: ownerUserId ?? null,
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
        jiraProjectKey: data.jiraProjectKey?.trim().toUpperCase() || null,
        jiraSiteUrl: data.jiraSiteUrl?.trim().replace(/\/$/, "") || null,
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

  private projectByIdWhere(id: string, ownerUserId?: string) {
    if (!ownerUserId) return eq(projects.projectId, id);
    return and(
      eq(projects.projectId, id),
      or(eq(projects.ownerUserId, ownerUserId), isNull(projects.ownerUserId)),
    );
  }

  async getProject(id: string, ownerUserId?: string): Promise<Project | undefined> {
    const d = this.requireDb();
    const [row] = await d.select().from(projects).where(this.projectByIdWhere(id, ownerUserId)).limit(1);
    if (!row) return undefined;
    return this.hydrateRow(d, row);
  }

  /** Read path — pass `undefined` listOwnerFilter when all executions are visible. */
  async getProjectForRead(id: string, listOwnerFilter?: string): Promise<Project | undefined> {
    return this.getProject(id, listOwnerFilter);
  }

  /** Lightweight scope-creep context — avoids full PRD/story hydrate for the start page. */
  async getScopeCreepContext(projectId: string): Promise<
    | {
        id: string;
        name: string;
        domain: string;
        platform: string;
        projectPublished: Date | null;
        pipelineStatus: string;
        jiraPayload: JiraPayload | null;
        jiraIdMaps: JiraIdMaps;
        jiraSiteUrl: string | null;
        jiraProjectKey: string | null;
        epicCount: number;
        storyCount: number;
        storyBaselines: { id: string; title: string }[];
      }
    | undefined
  > {
    const d = this.requireDb();
    const [row] = await d
      .select({
        projectId: projects.projectId,
        projectName: projects.projectName,
        projectDomain: projects.projectDomain,
        projectPlatform: projects.projectPlatform,
        projectPublished: projects.projectPublished,
        pipelineStatus: projects.pipelineStatus,
        jiraPayload: projects.jiraPayload,
        jiraIdMaps: projects.jiraIdMaps,
        jiraSiteUrl: projects.jiraSiteUrl,
        jiraProjectKey: projects.jiraProjectKey,
      })
      .from(projects)
      .where(eq(projects.projectId, projectId))
      .limit(1);

    if (!row) return undefined;

    const pid = row.projectId;

    const [epicCountRow, storyCountRow, storyRows] = await Promise.all([
      d.select({ value: count() }).from(epicsTable).where(eq(epicsTable.projectId, pid)),
      d.select({ value: count() }).from(userStoryTable).where(eq(userStoryTable.projectId, pid)),
      d
        .select({
          legacyStoryId: userStoryTable.legacyStoryId,
          usId: userStoryTable.usId,
          usTitle: userStoryTable.usTitle,
        })
        .from(userStoryTable)
        .where(eq(userStoryTable.projectId, pid)),
    ]);

    const jiraIdMapsFromRows = await this.buildJiraMapsFromTable(d, pid);
    const jiraIdMaps = mergeJiraMaps(row.jiraIdMaps ?? emptyJiraMaps(), jiraIdMapsFromRows) ?? emptyJiraMaps();

    return {
      id: pid,
      name: row.projectName,
      domain: row.projectDomain,
      platform: row.projectPlatform,
      projectPublished: row.projectPublished ?? null,
      pipelineStatus: row.pipelineStatus ?? "idle",
      jiraPayload: row.jiraPayload ?? null,
      jiraIdMaps,
      jiraSiteUrl: row.jiraSiteUrl ?? null,
      jiraProjectKey: row.jiraProjectKey ?? null,
      epicCount: Number(epicCountRow[0]?.value ?? 0),
      storyCount: Number(storyCountRow[0]?.value ?? 0),
      storyBaselines: storyRows.map((sr) => ({
        id: sr.legacyStoryId || sr.usId,
        title: sr.usTitle ?? "",
      })),
    };
  }

  async listProjects(ownerUserId?: string, jiraProjectKey?: string, jiraSiteUrl?: string): Promise<Project[]> {
    const d = this.requireDb();

    const conditions = [];
    if (ownerUserId) {
      // Include legacy rows with no owner_user_id (shared dev DB / pre-auth migrations).
      conditions.push(or(eq(projects.ownerUserId, ownerUserId), isNull(projects.ownerUserId)));
    }
    if (jiraProjectKey?.trim()) {
      const key = jiraProjectKey.trim().toUpperCase();
      conditions.push(sql`
        upper(coalesce(
          nullif(trim(${projects.jiraProjectKey}), ''),
          nullif(trim(${projects.jiraPayload}->>'projectKey'), '')
        )) = ${key}
      `);
    }
    if (jiraSiteUrl?.trim()) {
      const site = normalizeJiraSiteUrl(jiraSiteUrl);
      const legacySite = defaultLegacyJiraSiteUrl();
      conditions.push(sql`
        (
          lower(trim(coalesce(${projects.jiraSiteUrl}, ''))) = ${site}
          OR ${projects.jiraSiteUrl} IS NULL
          OR trim(${projects.jiraSiteUrl}) = ''
          OR (
            (${projects.jiraSiteUrl} IS NULL OR trim(${projects.jiraSiteUrl}) = '')
            AND ${site} = ${legacySite}
          )
        )
      `);
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined;

    // Explicit column projection — exclude heavy blob columns (extractedText, attachments, uiPrompt, jiraPayload).
    const listSelect = {
      projectId:            projects.projectId,
      projectName:          projects.projectName,
      projectDomain:        projects.projectDomain,
      projectPlatform:      projects.projectPlatform,
      projectDescription:   projects.projectDescription,
      projectCreatedBy:     projects.projectCreatedBy,
      ownerUserId:          projects.ownerUserId,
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
      jiraProjectKey:       projects.jiraProjectKey,
      jiraSiteUrl:          projects.jiraSiteUrl,
      isScopeCreepSession:  projects.isScopeCreepSession,
      parentProjectId:      projects.parentProjectId,
    };

    const rows = where
      ? await d.select(listSelect).from(projects).where(where).orderBy(asc(projects.projectCreatedAt))
      : await d.select(listSelect).from(projects).orderBy(asc(projects.projectCreatedAt));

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
      ownerUserId: row.ownerUserId ?? null,
      attachments: [],           // not fetched in list query — full data available via getProject()
      currentStep: row.currentStep,
      prdSections: null,
      hldSections: null,
      capabilities: null,
      epics: null,
      stories: null,
      usGovernance: null,
      jiraPayload: null,          // not fetched in list query — use jiraProjectKey / getProject()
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
      jiraProjectKey: row.jiraProjectKey ?? null,
      jiraSiteUrl: row.jiraSiteUrl ?? null,
      isScopeCreepSession: Boolean(row.isScopeCreepSession),
      parentProjectId: row.parentProjectId ?? null,
    };
  }

  async updateProject(
    id: string,
    data: Partial<Project>,
    options?: UpdateProjectOptions,
    ownerUserId?: string,
  ): Promise<Project | undefined> {
    const d = this.requireDb();
    const current = await this.getProject(id, ownerUserId);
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
    return this.getProject(id, ownerUserId);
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
   * Persist repo-tree / code-scan outputs without rewriting PRD, epics, or stories.
   * Full persistFullProject on large baselines often hits query_timeout after code-scan.
   */
  async patchCodeWorkspace(
    projectId: string,
    data: { codeWorkspace?: CodeWorkspace | null; config?: Project["config"] },
  ): Promise<void> {
    const d = this.requireDb();
    const rowPatch: Record<string, unknown> = {};
    if (data.codeWorkspace !== undefined) rowPatch.codeWorkspace = data.codeWorkspace;
    if (data.config) rowPatch.config = data.config;
    if (!Object.keys(rowPatch).length) return;
    await d.update(projects).set(rowPatch).where(eq(projects.projectId, projectId));
  }

  /**
   * Persist analyze-prd outputs without rewriting epics/stories/capabilities.
   * Scope creep sessions clone a large baseline — full persistFullProject often hit query_timeout.
   */
  async saveAnalyzePrdResults(
    projectId: string,
    data: {
      prdSections: PrdSection[];
      hldSections?: PrdSection[] | null;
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
      if (data.hldSections !== undefined) rowPatch.hldContent = data.hldSections;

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

  async deleteProject(id: string, ownerUserId?: string): Promise<boolean> {
    const d = this.requireDb();
    const res = await d.delete(projects).where(this.projectByIdWhere(id, ownerUserId)).returning({ id: projects.projectId });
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

    // One AI PRD action → one HIL "PRD Edits" count (prdSections + qualityData often change together).
    const prdAiFields = new Set(["prdSections", "qualityData"]);
    let rowsToInsert = rows;
    if (
      options?.editSource === "ai" &&
      rows.length > 1 &&
      rows.every((r) => prdAiFields.has(r.fieldName))
    ) {
      rowsToInsert = [
        rows.find((r) => r.fieldName === "prdSections") ?? rows[0],
      ];
    }

    if (rowsToInsert.length === 0) return;
    try {
      await d.insert(editHistoryTable).values(rowsToInsert);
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
    let prdSections: PrdSection[] | null = prdRow?.prdContent ?? null;
    let hldSections: PrdSection[] | null = row.hldContent ?? null;
    const migrated = migrateLegacyPrdHldSplit(prdSections, hldSections);
    prdSections = migrated.prdSections.length ? migrated.prdSections : prdSections;
    hldSections = migrated.hldSections.length ? migrated.hldSections : hldSections;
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
      ownerUserId: row.ownerUserId ?? null,
      attachments: row.attachments ?? [],
      currentStep: row.currentStep,
      prdSections,
      hldSections,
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
      jiraProjectKey: row.jiraProjectKey ?? null,
      jiraSiteUrl: row.jiraSiteUrl ?? null,
      isScopeCreepSession: Boolean(row.isScopeCreepSession),
      parentProjectId: row.parentProjectId ?? null,
      syncedFromJiraAt: row.syncedFromJiraAt ?? null,
      codeWorkspace: row.codeWorkspace ?? null,
    };

    if (base.isScopeCreepSession && base.stories?.length) {
      const session = await this.getScopeCreepSessionByProjectId(pid);
      if (session) {
        const snapshots = await this.getScopeCreepJiraSnapshots(session.sessionId);
        if (snapshots.length > 0) {
          const titleByLocalId = new Map<string, string>();
          for (const snap of snapshots) {
            if (snap.localStoryId && snap.summary?.trim()) {
              titleByLocalId.set(snap.localStoryId, snap.summary.trim());
            }
          }
          if (titleByLocalId.size > 0) {
            base.stories = base.stories.map((story) => {
              const jiraTitle = titleByLocalId.get(story.id);
              return jiraTitle ? { ...story, title: jiraTitle } : story;
            });
          }
        }
      }
    }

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
          jiraProjectKey: p.jiraProjectKey ?? null,
          jiraSiteUrl: p.jiraSiteUrl ?? null,
          qualityData: p.qualityData ?? null,
          hldContent: p.hldSections ?? null,
          ingestionStats: p.ingestionStats ?? null,
          jiraIdMaps: p.jiraIdMaps ?? null,
          syncedFromJiraAt: p.syncedFromJiraAt ?? null,
          codeWorkspace: p.codeWorkspace ?? null,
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
        findings: ug?.findings ?? null,
        violationSummary: ug?.violationSummary ?? null,
        totalStoryCount: ug?.totalStoryCount ?? null,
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

  // ─── Scope Creep Methods ────────────────────────────────────────────────────

  /**
   * Creates the scope-creep child project and session in one transaction so the
   * session FK always references a committed `projects.project_id`.
   */
  /** Creates child project + session without hydrating the full project graph (faster). */
  async createScopeCreepProjectAndSessionFast(params: {
    originalProjectId: string;
    sessionName: string;
    insertProject: InsertProject;
  }): Promise<{ projectId: string; session: typeof scopeCreepSessions.$inferSelect }> {
    const d = this.requireDb();
    const cfg = defaultConfig(params.insertProject);
    const createdBy = params.insertProject.createdBy?.trim() || null;

    const { projectId, session } = await d.transaction(async (tx) => {
      const [row] = await tx
        .insert(projects)
        .values({
          projectName: params.insertProject.name,
          projectDomain: params.insertProject.domain,
          projectPlatform: params.insertProject.platform,
          projectDescription: params.insertProject.description,
          projectCreatedBy: createdBy,
          attachments: params.insertProject.attachments ?? [],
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
          isScopeCreepSession: 1,
          parentProjectId: params.originalProjectId,
        })
        .returning();

      if (!row) throw new Error("Failed to create scope creep project");

      const pid = row.projectId;

      await tx.insert(prdTable).values({
        projectId: pid,
        prdVersion: 1,
        prdContent: null,
        prdQualityScore: null,
        prdEditCount: 0,
        prdCreatedBy: createdBy || PRD_CREATED_BY_FALLBACK,
      });

      await tx.insert(usGovernanceTable).values({
        projectId: pid,
        overallScore: null,
        passThreshold: null,
        prdEpicCoverage: null,
        acQuality: null,
        investScore: null,
        clarityScore: null,
      });

      const [sessionRow] = await tx
        .insert(scopeCreepSessions)
        .values({
          projectId: pid,
          originalProjectId: params.originalProjectId,
          sessionName: params.sessionName,
          status: "draft",
        })
        .returning();

      if (!sessionRow) throw new Error("Failed to create scope creep session");

      return { projectId: pid, session: sessionRow };
    });

    return { projectId, session };
  }

  async createScopeCreepProjectAndSession(params: {
    originalProjectId: string;
    sessionName: string;
    insertProject: InsertProject;
  }): Promise<{ project: Project; session: typeof scopeCreepSessions.$inferSelect }> {
    const { projectId, session } = await this.createScopeCreepProjectAndSessionFast(params);
    const project = await this.getProject(projectId);
    if (!project) throw new Error("Failed to hydrate scope creep project");
    return { project, session };
  }

  async createScopeCreepSession(data: {
    projectId: string;
    originalProjectId: string;
    sessionName: string;
    status: string;
  }): Promise<any> {
    const d = this.requireDb();
    
    const result = await d.insert(scopeCreepSessions).values({
      projectId: data.projectId,
      originalProjectId: data.originalProjectId,
      sessionName: data.sessionName,
      status: data.status,
    }).returning();
    
    return result[0];
  }

  async getScopeCreepSession(sessionId: string): Promise<any | undefined> {
    const d = await db;
    if (!d) throw new Error("Database not connected");
    
    const rows = await d.select().from(scopeCreepSessions).where(eq(scopeCreepSessions.sessionId, sessionId));
    return rows[0];
  }

  async getScopeCreepSessionByProjectId(projectId: string): Promise<typeof scopeCreepSessions.$inferSelect | undefined> {
    const d = this.requireDb();
    const [row] = await d
      .select()
      .from(scopeCreepSessions)
      .where(eq(scopeCreepSessions.projectId, projectId))
      .limit(1);
    return row;
  }

  /** Baseline artifact ids from the original (parent) project for new vs existing UI. */
  async getScopeCreepParentBaseline(originalProjectId: string): Promise<{
    projectName: string;
    attachmentNames: string[];
    prdSectionIds: string[];
    prdSections: Array<{ id: string; title: string; content: string }>;
    capabilityIds: string[];
    epicIds: string[];
    storyIds: string[];
    extractedText: string | null;
    entitiesFound: number;
  } | undefined> {
    const d = this.requireDb();
    const [row] = await d
      .select({
        projectName: projects.projectName,
        attachments: projects.attachments,
        extractedText: projects.extractedText,
        ingestionStats: projects.ingestionStats,
      })
      .from(projects)
      .where(eq(projects.projectId, originalProjectId))
      .limit(1);

    if (!row) return undefined;

    const [prdRows, capRows, epicRows, storyRows] = await Promise.all([
      d
        .select({ prdContent: prdTable.prdContent })
        .from(prdTable)
        .where(eq(prdTable.projectId, originalProjectId))
        .orderBy(desc(prdTable.prdVersion))
        .limit(1),
      d
        .select({ legacyCapId: capabilitiesTable.legacyCapId, capId: capabilitiesTable.capId })
        .from(capabilitiesTable)
        .where(eq(capabilitiesTable.projectId, originalProjectId)),
      d
        .select({ legacyEpicId: epicsTable.legacyEpicId, epicId: epicsTable.epicId })
        .from(epicsTable)
        .where(eq(epicsTable.projectId, originalProjectId)),
      d
        .select({ legacyStoryId: userStoryTable.legacyStoryId, usId: userStoryTable.usId })
        .from(userStoryTable)
        .where(eq(userStoryTable.projectId, originalProjectId)),
    ]);

    const prdSections = (prdRows[0]?.prdContent ?? []) as PrdSection[];
    const parentIngestion = row.ingestionStats as { entitiesFound?: number } | null | undefined;
    const entitiesFound =
      typeof parentIngestion?.entitiesFound === 'number' && parentIngestion.entitiesFound >= 0
        ? parentIngestion.entitiesFound
        : 0;

    return {
      projectName: row.projectName,
      attachmentNames: (row.attachments ?? []).map((a) => a.name),
      prdSectionIds: prdSections.map((s) => s.id),
      prdSections: prdSections.map((s) => ({
        id: s.id,
        title: s.title ?? '',
        content: s.content ?? '',
      })),
      capabilityIds: capRows.map((c) => c.legacyCapId || c.capId),
      epicIds: epicRows.map((e) => e.legacyEpicId || e.epicId),
      storyIds: storyRows.map((s) => s.legacyStoryId || s.usId),
      extractedText: row.extractedText ?? null,
      entitiesFound,
    };
  }

  async getProjectScopeCreepWorkflowContext(projectId: string): Promise<
    | {
        sessionId: string;
        originalProjectId: string;
        originalProjectName: string;
        /** New-upload extracted text (session DB blob minus parent baseline). */
        incrementalExtractedText: string;
        baseline: {
          attachmentNames: string[];
          prdSectionIds: string[];
          prdSections: Array<{ id: string; title: string; content: string }>;
          capabilityIds: string[];
          epicIds: string[];
          storyIds: string[];
          extractedText: string | null;
          entitiesFound: number;
        };
      }
    | undefined
  > {
    const d = this.requireDb();
    const [row] = await d
      .select({
        isScopeCreepSession: projects.isScopeCreepSession,
        parentProjectId: projects.parentProjectId,
        extractedText: projects.extractedText,
      })
      .from(projects)
      .where(eq(projects.projectId, projectId))
      .limit(1);

    if (!row?.isScopeCreepSession || !row.parentProjectId) return undefined;

    const session = await this.getScopeCreepSessionByProjectId(projectId);
    const parentBaseline = await this.getScopeCreepParentBaseline(row.parentProjectId);
    if (!parentBaseline) return undefined;

    const incrementalExtractedText = computeScopeCreepIncrementalExtractedText(
      row.extractedText,
      parentBaseline.extractedText,
    );

    return {
      sessionId: session?.sessionId ?? "",
      originalProjectId: row.parentProjectId,
      originalProjectName: parentBaseline.projectName,
      incrementalExtractedText,
        baseline: {
          attachmentNames: parentBaseline.attachmentNames,
          prdSectionIds: parentBaseline.prdSectionIds,
          prdSections: parentBaseline.prdSections,
          capabilityIds: parentBaseline.capabilityIds,
        epicIds: parentBaseline.epicIds,
        storyIds: parentBaseline.storyIds,
        extractedText: parentBaseline.extractedText,
        entitiesFound: parentBaseline.entitiesFound,
      },
    };
  }

  async insertJiraSyncHistory(projectId: string, change: {
    jiraKey: string;
    field: string;
    dbValue: string;
    jiraValue: string;
    changed: boolean;
  }): Promise<void> {
    await this.insertJiraSyncHistoryBatch(projectId, [change]);
  }

  async insertJiraSyncHistoryBatch(
    projectId: string,
    changes: Array<{
      jiraKey: string;
      field: string;
      dbValue: string;
      jiraValue: string;
      changed: boolean;
    }>,
  ): Promise<void> {
    if (!changes.length) return;
    const d = this.requireDb();
    await d.insert(jiraSyncHistory).values(
      changes.map((change) => ({
        projectId,
        jiraKey: change.jiraKey,
        fieldName: change.field,
        originalValue: change.dbValue,
        jiraValue: change.jiraValue,
        changeDetected: change.changed ? 1 : 0,
      })),
    );
  }

  /** Seed child project rows from parent baseline without two full hydrates. */
  async seedScopeCreepChildFromParent(
    childId: string,
    parent: Project,
    overrides: Partial<Project>,
  ): Promise<void> {
    const seed: Project = {
      ...parent,
      id: childId,
      ...overrides,
      attachments: overrides.attachments ?? parent.attachments ?? [],
      config: overrides.config ?? parent.config,
      jiraIdMaps: overrides.jiraIdMaps ?? parent.jiraIdMaps,
    };
    await this.persistFullProject(childId, seed);
  }

  /** Lightweight parent row for scope-creep session create (no story/epic hydrate). */
  async getProjectSeedRow(projectId: string): Promise<
    | {
        projectDescription: string;
        projectCreatedBy: string | null;
        attachments: Project["attachments"];
        config: Project["config"];
        extractedText: string | null;
        uiPrompt: string | null;
        qualityData: unknown;
        ingestionStats: unknown;
        jiraPayload: JiraPayload | null;
        jiraIdMaps: JiraIdMaps | null;
      }
    | undefined
  > {
    const d = this.requireDb();
    const [row] = await d
      .select({
        projectDescription: projects.projectDescription,
        projectCreatedBy: projects.projectCreatedBy,
        attachments: projects.attachments,
        config: projects.config,
        extractedText: projects.extractedText,
        uiPrompt: projects.uiPrompt,
        qualityData: projects.qualityData,
        ingestionStats: projects.ingestionStats,
        jiraPayload: projects.jiraPayload,
        jiraIdMaps: projects.jiraIdMaps,
      })
      .from(projects)
      .where(eq(projects.projectId, projectId))
      .limit(1);
    return row;
  }

  /**
   * Fast SQL clone of parent baseline into scope-creep child (bulk inserts).
   * Avoids getProject + persistFullProject row-by-row re-insert.
   */
  async cloneScopeCreepBaselineInDb(params: {
    parentProjectId: string;
    childProjectId: string;
    jiraIdMaps: JiraIdMaps;
    jiraTitleByLocalId: Map<string, string>;
    syncedAt: Date;
  }): Promise<{ storyCount: number }> {
    const d = this.requireDb();
    const { parentProjectId, childProjectId, jiraIdMaps, jiraTitleByLocalId, syncedAt } = params;

    return d.transaction(async (tx) => {
      const [parentRow] = await tx
        .select()
        .from(projects)
        .where(eq(projects.projectId, parentProjectId))
        .limit(1);
      if (!parentRow) throw new Error("Parent project not found");

      await tx
        .update(projects)
        .set({
          projectDescription: parentRow.projectDescription,
          projectCreatedBy: parentRow.projectCreatedBy,
          attachments: parentRow.attachments ?? [],
          config: parentRow.config,
          extractedText: parentRow.extractedText,
          uiPrompt: parentRow.uiPrompt,
          qualityData: parentRow.qualityData,
          ingestionStats: parentRow.ingestionStats,
          jiraPayload: parentRow.jiraPayload,
          jiraIdMaps,
          currentStep: 1,
          pipelineStatus: "idle",
          projectPublished: null,
          projectStatus: "draft",
          syncedFromJiraAt: syncedAt,
        })
        .where(eq(projects.projectId, childProjectId));

      const [parentPrd] = await tx
        .select()
        .from(prdTable)
        .where(eq(prdTable.projectId, parentProjectId))
        .orderBy(desc(prdTable.prdVersion))
        .limit(1);

      await tx.delete(prdTable).where(eq(prdTable.projectId, childProjectId));
      let childPrdId: string | null = null;
      if (parentPrd) {
        const [ins] = await tx
          .insert(prdTable)
          .values({
            projectId: childProjectId,
            prdVersion: parentPrd.prdVersion ?? 1,
            prdContent: parentPrd.prdContent,
            prdQualityScore: parentPrd.prdQualityScore,
            prdEditCount: parentPrd.prdEditCount ?? 0,
            prdCreatedBy: parentPrd.prdCreatedBy,
          })
          .returning({ prdId: prdTable.prdId });
        childPrdId = ins?.prdId ?? null;
      }

      const parentCaps = await tx
        .select()
        .from(capabilitiesTable)
        .where(eq(capabilitiesTable.projectId, parentProjectId));
      await tx.delete(capabilitiesTable).where(eq(capabilitiesTable.projectId, childProjectId));
      if (parentCaps.length) {
        await tx.insert(capabilitiesTable).values(
          parentCaps.map((c) => ({
            projectId: childProjectId,
            legacyCapId: c.legacyCapId,
            capName: c.capName,
            capRisk: c.capRisk,
            capReqCount: c.capReqCount,
          })),
        );
      }

      const parentEpics = await tx
        .select()
        .from(epicsTable)
        .where(eq(epicsTable.projectId, parentProjectId));
      await tx.delete(epicsTable).where(eq(epicsTable.projectId, childProjectId));

      const epicIdMap = new Map<string, string>();
      if (parentEpics.length) {
        const insertedEpics = await tx
          .insert(epicsTable)
          .values(
            parentEpics.map((e) => ({
              projectId: childProjectId,
              prdId: childPrdId,
              legacyEpicId: e.legacyEpicId,
              epicTitle: e.epicTitle,
              epicDescription: e.epicDescription,
              epicPriority: e.epicPriority,
              epicFeatures: e.epicFeatures,
              epicEditCount: e.epicEditCount ?? 0,
            })),
          )
          .returning({ epicId: epicsTable.epicId, legacyEpicId: epicsTable.legacyEpicId });

        for (let i = 0; i < parentEpics.length; i++) {
          const parentEpicId = parentEpics[i]!.epicId;
          const childEpicId = insertedEpics[i]?.epicId;
          if (childEpicId) epicIdMap.set(parentEpicId, childEpicId);
        }
      }

      const parentStories = await tx
        .select()
        .from(userStoryTable)
        .where(eq(userStoryTable.projectId, parentProjectId));
      await tx.delete(userStoryTable).where(eq(userStoryTable.projectId, childProjectId));

      const storyIdMap = new Map<string, string>();
      if (parentStories.length) {
        const insertedStories = await tx
          .insert(userStoryTable)
          .values(
            parentStories.map((s) => {
              const localId = s.legacyStoryId || s.usId;
              const jiraTitle = jiraTitleByLocalId.get(localId);
              return {
                projectId: childProjectId,
                epicId: epicIdMap.get(s.epicId) ?? s.epicId,
                legacyStoryId: s.legacyStoryId,
                usTitle: jiraTitle ?? s.usTitle,
                usAsA: s.usAsA,
                usIWant: s.usIWant,
                usSoThat: s.usSoThat,
                usQualityScore: s.usQualityScore,
                usConfidence: s.usConfidence,
                usEditCount: s.usEditCount ?? 0,
                usJiraId: s.usJiraId,
                storyType: s.storyType,
                isIncremental: 0,
              };
            }),
          )
          .returning({ usId: userStoryTable.usId });

        for (let i = 0; i < parentStories.length; i++) {
          const parentStoryId = parentStories[i]!.usId;
          const childStoryId = insertedStories[i]?.usId;
          if (childStoryId) storyIdMap.set(parentStoryId, childStoryId);
        }
      }

      const parentStoryIds = parentStories.map((s) => s.usId);
      await tx.delete(acceptanceCriteriaTable).where(eq(acceptanceCriteriaTable.projectId, childProjectId));
      if (parentStoryIds.length) {
        const parentAcs = await tx
          .select()
          .from(acceptanceCriteriaTable)
          .where(inArray(acceptanceCriteriaTable.usId, parentStoryIds));

        if (parentAcs.length) {
          await tx.insert(acceptanceCriteriaTable).values(
            parentAcs.map((ac) => ({
              projectId: childProjectId,
              usId: storyIdMap.get(ac.usId) ?? ac.usId,
              legacyAcId: ac.legacyAcId,
              acTitle: ac.acTitle,
              acType: ac.acType,
              acGiven: ac.acGiven,
              acWhen: ac.acWhen,
              acThen: ac.acThen,
              acEditCount: ac.acEditCount ?? 0,
            })),
          );
        }
      }

      const [parentUg] = await tx
        .select()
        .from(usGovernanceTable)
        .where(eq(usGovernanceTable.projectId, parentProjectId))
        .limit(1);
      await tx.delete(usGovernanceTable).where(eq(usGovernanceTable.projectId, childProjectId));
      if (parentUg) {
        await tx.insert(usGovernanceTable).values({
          projectId: childProjectId,
          overallScore: parentUg.overallScore,
          passThreshold: parentUg.passThreshold,
          prdEpicCoverage: parentUg.prdEpicCoverage,
          acQuality: parentUg.acQuality,
          investScore: parentUg.investScore,
          clarityScore: parentUg.clarityScore,
          findings: parentUg.findings,
          violationSummary: parentUg.violationSummary,
          totalStoryCount: parentUg.totalStoryCount,
        });
      }

      const parentMappings = await tx
        .select()
        .from(jiraMappingsTable)
        .where(eq(jiraMappingsTable.projectId, parentProjectId));
      await tx.delete(jiraMappingsTable).where(eq(jiraMappingsTable.projectId, childProjectId));
      if (parentMappings.length) {
        const mappingRows = parentMappings
          .map((m) => {
            const internalId =
              m.entityType === "epic"
                ? epicIdMap.get(m.internalId)
                : m.entityType === "us"
                  ? storyIdMap.get(m.internalId)
                  : m.internalId;
            if (!internalId) return null;
            return {
              projectId: childProjectId,
              internalId,
              entityType: m.entityType,
              jiraId: m.jiraId,
              jiraUrl: m.jiraUrl,
            };
          })
          .filter((row): row is NonNullable<typeof row> => row !== null);
        if (mappingRows.length) {
          await tx.insert(jiraMappingsTable).values(mappingRows);
        }
      }

      return { storyCount: parentStories.length };
    });
  }

  async insertScopeCreepJiraSnapshots(
    sessionId: string,
    projectId: string,
    issues: Array<{
      jiraKey: string;
      localStoryId?: string | null;
      summary?: string | null;
      description?: string | null;
      status?: string | null;
      issueType?: string | null;
    }>,
  ): Promise<void> {
    const d = this.requireDb();
    if (issues.length === 0) return;

    await d.insert(scopeCreepJiraSnapshot).values(
      issues.map((issue) => ({
        sessionId,
        projectId,
        jiraKey: issue.jiraKey,
        localStoryId: issue.localStoryId ?? null,
        summary: issue.summary ?? null,
        description: issue.description ?? null,
        status: issue.status ?? null,
        issueType: issue.issueType ?? null,
      })),
    );
  }

  async completeScopeCreepJiraSync(
    sessionId: string,
    opts: { existingStoriesCount: number; newStoriesCount?: number },
  ): Promise<void> {
    const d = this.requireDb();
    await d
      .update(scopeCreepSessions)
      .set({
        jiraSyncCompletedAt: new Date(),
        existingStoriesCount: opts.existingStoriesCount,
        newStoriesCount: opts.newStoriesCount ?? 0,
        updatedAt: new Date(),
      })
      .where(eq(scopeCreepSessions.sessionId, sessionId));
  }

  async getScopeCreepJiraSnapshots(sessionId: string): Promise<
    Array<{
      snapshotId: string;
      jiraKey: string;
      localStoryId: string | null;
      summary: string | null;
      description: string | null;
      status: string | null;
      issueType: string | null;
      fetchedAt: Date | null;
    }>
  > {
    const d = this.requireDb();
    const rows = await d
      .select({
        snapshotId: scopeCreepJiraSnapshot.snapshotId,
        jiraKey: scopeCreepJiraSnapshot.jiraKey,
        localStoryId: scopeCreepJiraSnapshot.localStoryId,
        summary: scopeCreepJiraSnapshot.summary,
        description: scopeCreepJiraSnapshot.description,
        status: scopeCreepJiraSnapshot.status,
        issueType: scopeCreepJiraSnapshot.issueType,
        fetchedAt: scopeCreepJiraSnapshot.fetchedAt,
      })
      .from(scopeCreepJiraSnapshot)
      .where(eq(scopeCreepJiraSnapshot.sessionId, sessionId));
    return rows;
  }

  async getJiraSyncHistory(projectId: string): Promise<any[]> {
    const d = await db;
    if (!d) throw new Error("Database not connected");
    
    const rows = await d.select().from(jiraSyncHistory)
      .where(eq(jiraSyncHistory.projectId, projectId))
      .orderBy(desc(jiraSyncHistory.syncTimestamp));
    
    return rows;
  }

  async insertIncrementalPrdSection(data: {
    scopeCreepSessionId: string;
    prdSectionId: string;
    sectionName: string;
    content: string;
    isNew: boolean;
  }): Promise<void> {
    const d = await db;
    if (!d) throw new Error("Database not connected");
    
    await d.insert(incrementalPrdSections).values({
      scopeCreepSessionId: data.scopeCreepSessionId,
      prdSectionId: data.prdSectionId,
      sectionName: data.sectionName,
      content: data.content,
      isNew: data.isNew ? 1 : 0,
    });
  }

  async getIncrementalPrdSections(sessionId: string): Promise<any[]> {
    const d = await db;
    if (!d) throw new Error("Database not connected");
    
    const rows = await d.select().from(incrementalPrdSections)
      .where(eq(incrementalPrdSections.scopeCreepSessionId, sessionId))
      .orderBy(asc(incrementalPrdSections.createdAt));
    
    return rows;
  }
}
