import {
  and,
  avg,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  min,
  or,
  sql,
} from "drizzle-orm";
import { db } from "./db";
import type { DashboardMetricsResponse } from "@shared/dashboardMetrics";
import {
  agentObsrvTable,
  dashboardSettingsTable,
  editHistoryTable,
  epicsTable,
  prdTable,
  projects,
  usGovernanceTable,
  userStoryTable,
} from "@shared/schema";

export type DashboardMetricsQuery = {
  domains: string[];
  platforms: string[];
  projectIds: string[];
  preset: "7d" | "30d" | "90d" | "all";
  ownerUserId?: string;
};

function governanceScoreLabel(score: number | null): string | null {
  if (score === null) return null;
  if (score >= 90) return "Excellent";
  if (score >= 80) return "Good";
  if (score >= 70) return "Acceptable";
  if (score >= 60) return "Needs Improvement";
  return "Poor";
}

function parsePresetRange(preset: DashboardMetricsQuery["preset"]): { from: Date; to: Date } | null {
  if (preset === "all") return null;
  const to = new Date();
  const from = new Date(to);
  const days = preset === "7d" ? 7 : preset === "30d" ? 30 : 90;
  from.setDate(from.getDate() - days);
  from.setHours(0, 0, 0, 0);
  return { from, to };
}

/** Story types omitted from "Story Quality Distribution" (ENH / SPIKE not shown on dashboard). */
function isExcludedStoryTypeForQualityChart(storyType: string | null | undefined): boolean {
  if (storyType == null) return false;
  const t = String(storyType).trim().toUpperCase();
  return t === "ENH" || t === "ENHANCEMENT" || t === "SPIKE";
}

/** Map PATCH `fieldName` from edit_history to HIL buckets (aligned with recordProjectEditHistory keys). */
function hilBucketForFieldName(fieldName: string): "prd" | "epic" | "us" | "test" | null {
  const prd = new Set([
    "prdSections",
    "qualityData",
    "ingestionStats",
    "extractedText",
    "uiPrompt",
    "currentStep",
    "description",
    "attachments",
    "name",
    "domain",
    "platform",
    "config",
    "pipelineStatus",
    "jiraPayload",
    "jiraIdMaps",
    "projectPublished",
    "userFeedbackRating",
    "userFeedbackComment",
  ]);
  const epic = new Set(["epics", "capabilities"]);
  const us = new Set(["stories", "usGovernance"]);
  const test = new Set(["testCases", "qaGovernance"]);
  if (prd.has(fieldName)) return "prd";
  if (epic.has(fieldName)) return "epic";
  if (us.has(fieldName)) return "us";
  if (test.has(fieldName)) return "test";
  return null;
}

function isHumanHilEditedBy(editedBy: string | null | undefined): boolean {
  const eb = (editedBy ?? "").trim().toLowerCase();
  return eb !== "" && eb !== "system";
}

function isAiHilRow(row: {
  editedBy: string | null;
  editSource: string | null;
}): boolean {
  if (row.editSource === "ai") return true;
  return (row.editedBy ?? "").trim().toLowerCase() === "ai";
}

function countsForHilRow(row: {
  fieldName: string | null;
  editedBy: string | null;
  editSource: string | null;
}): boolean {
  const bucket = hilBucketForFieldName(row.fieldName ?? "");
  if (!bucket) return false;
  if (bucket === "prd" || bucket === "epic" || bucket === "us") return isHumanHilEditedBy(row.editedBy) || isAiHilRow(row);
  return isHumanHilEditedBy(row.editedBy);
}

/** Map agent_obsrv.run_type (agent id) to dashboard generation buckets. */
function generationBucketForRunType(runType: string | null | undefined): "PRD" | "Epic" | "Stories" | null {
  if (!runType) return null;
  const r = runType.toLowerCase();
  if (r === "structuring" || r === "prd_quality" || r === "prd_export") return "PRD";
  if (r === "decomposition") return "Epic";
  if (r === "story_generator" || r === "test_case" || r === "qa_governance") return "Stories";
  return null;
}

async function ensureDashboardSettings(d: NonNullable<typeof db>): Promise<void> {
  const existing = await d.select().from(dashboardSettingsTable).limit(1);
  if (existing.length === 0) {
    await d.insert(dashboardSettingsTable).values({ productivityMultiplier: "160" });
  }
}

function feedbackFromSettingsRow(row: typeof dashboardSettingsTable.$inferSelect | undefined) {
  const fbRating = row?.averageFeedback != null ? Number(row.averageFeedback) : null;
  const averageRating =
    fbRating != null && !Number.isNaN(fbRating) ? Math.round(fbRating * 10) / 10 : null;
  const t = row?.latestUserFeedback?.trim();
  const recentComments = t ? [t] : [];
  return { averageRating, recentComments };
}

/** Writes Jira-step user feedback into `dashboard_settings` (single config row). */
export async function saveDashboardSettingsUserFeedback(params: {
  projectId: string;
  rating: number;
  comment: string | null;
}): Promise<void> {
  const d = db;
  if (!d) return;
  await ensureDashboardSettings(d);
  const rating = Math.min(5, Math.max(1, Math.round(params.rating)));
  const [row] = await d
    .select({ settingsId: dashboardSettingsTable.settingsId })
    .from(dashboardSettingsTable)
    .limit(1);
  if (!row) return;
  await d
    .update(dashboardSettingsTable)
    .set({
      projectId: params.projectId,
      averageFeedback: String(rating),
      latestUserFeedback: params.comment?.trim() ? params.comment.trim() : null,
      updatedAt: new Date(),
    })
    .where(eq(dashboardSettingsTable.settingsId, row.settingsId));
}

export async function computeDashboardMetrics(q: DashboardMetricsQuery): Promise<DashboardMetricsResponse> {
  const d = db;
  if (!d) {
    throw new Error("DATABASE_URL is not configured");
  }

  await ensureDashboardSettings(d);
  const [settingsRow] = await d.select().from(dashboardSettingsTable).limit(1);
  const productivityMultiplier =
    settingsRow?.productivityMultiplier != null ? Number(settingsRow.productivityMultiplier) : null;
  const dashboardFeedback = feedbackFromSettingsRow(settingsRow);

  const range = parsePresetRange(q.preset);

  const projectConds = [];
  if (q.ownerUserId) {
    // Match listProjects / getProject: include legacy rows with no owner_user_id.
    projectConds.push(or(eq(projects.ownerUserId, q.ownerUserId), isNull(projects.ownerUserId))!);
  }
  if (q.domains.length > 0) projectConds.push(inArray(projects.projectDomain, q.domains));
  if (q.platforms.length > 0) projectConds.push(inArray(projects.projectPlatform, q.platforms));
  if (q.projectIds.length > 0) projectConds.push(inArray(projects.projectId, q.projectIds));
  if (range) {
    // Include projects with NULL projectCreatedAt (matches client-side behavior that skips the time check for null dates)
    const timeInRange = and(gte(projects.projectCreatedAt, range.from), lt(projects.projectCreatedAt, range.to));
    projectConds.push(or(timeInRange, sql`${projects.projectCreatedAt} IS NULL`)!);
  }

  const projectWhere = projectConds.length > 0 ? and(...projectConds) : undefined;

  // HIL counts all workflow edits for filtered projects (not only Jira-published).
  const hilProjectRows = projectWhere
    ? await d.select({ id: projects.projectId }).from(projects).where(projectWhere)
    : await d.select({ id: projects.projectId }).from(projects);
  const hilProjectIdList = hilProjectRows.map((r) => r.id);

  let prdEdits = 0;
  let epicEdits = 0;
  let usEdits = 0;
  let testCaseEdits = 0;
  let hilEventCount = 0;
  if (hilProjectIdList.length > 0) {
    const hilWhere = range
      ? and(
          inArray(editHistoryTable.projectId, hilProjectIdList),
          gte(editHistoryTable.editedAt, range.from),
          lt(editHistoryTable.editedAt, range.to),
        )
      : inArray(editHistoryTable.projectId, hilProjectIdList);
    const hilRows = await d
      .select({
        fieldName: editHistoryTable.fieldName,
        editedBy: editHistoryTable.editedBy,
        editSource: editHistoryTable.editSource,
        editedAt: editHistoryTable.editedAt,
        projectId: editHistoryTable.projectId,
      })
      .from(editHistoryTable)
      .where(hilWhere);
    const seenAiPrdActions = new Set<string>();
    for (const row of hilRows) {
      if (!countsForHilRow(row)) continue;
      const fn = row.fieldName ?? "";
      const b = hilBucketForFieldName(fn);
      if (b === "prd" && isAiHilRow(row)) {
        // One AI PRD action often wrote 2 rows (prdSections + qualityData) — count once.
        const ts = row.editedAt ? new Date(row.editedAt).getTime() : 0;
        const key = `${row.projectId}|${ts}`;
        if (seenAiPrdActions.has(key)) continue;
        seenAiPrdActions.add(key);
      }
      hilEventCount++;
      if (b === "prd") prdEdits++;
      else if (b === "epic") epicEdits++;
      else if (b === "us") usEdits++;
      else if (b === "test") testCaseEdits++;
    }
  }

  /**
   * Match Projects list + client `isProjectDashboardEligible`:
   * — "Published": Jira syncStatus success or pipeline `jira_pushed` / `jira_synced` or projectPublished set
   * A published project is always considered "Completed" (matches Projects page getStatus logic).
   */
  const jiraPublishedCond = or(
    sql`coalesce(${projects.jiraPayload}->>'syncStatus', '') in ('synced', 'complete', 'partial')`,
    inArray(projects.pipelineStatus, ["jira_pushed", "jira_synced"]),
    isNotNull(projects.projectPublished)
  );
  const dashboardEligibleCond = jiraPublishedCond;

  const combinedProjectWhere = projectWhere
    ? and(projectWhere, dashboardEligibleCond)
    : dashboardEligibleCond;

  const projectRows = await d
    .select({ id: projects.projectId })
    .from(projects)
    .where(combinedProjectWhere);

  const projectIdList = projectRows.map((r) => r.id);

  if (projectIdList.length === 0) {
    return {
      summary: {
        avgPrdQualityPercent: null,
        avgStoryQuality: null,
        lowestStoryQuality: null,
        avgUsGovernanceScore: null,
        usGovernanceRatingLabel: null,
        projectCount: 0,
        userStoriesCount: 0,
      },
      hil: { prdEdits, epicEdits, usEdits, testCaseEdits },
      generationTime: [
        { bucket: "PRD", avgSeconds: null },
        { bucket: "Epic", avgSeconds: null },
        { bucket: "Stories", avgSeconds: null },
      ],
      storyQualityByType: [],
      automation: { automatedPercent: null, hilPercent: null },
      productivityMultiplier: Number.isFinite(productivityMultiplier) ? productivityMultiplier : null,
      feedback: dashboardFeedback,
    };
  }

  const [prdAvgRow] = await d
    .select({
      v: avg(sql<number>`CAST(${prdTable.prdQualityScore} AS DOUBLE PRECISION)`),
    })
    .from(prdTable)
    .where(inArray(prdTable.projectId, projectIdList));

  let avgPrd: number | null = null;
  const prdNum = prdAvgRow?.v != null ? Number(prdAvgRow.v) : null;
  if (prdNum != null && !Number.isNaN(prdNum)) {
    avgPrd = Math.round(prdNum);
  } else {
    const [fallbackPrd] = await d
      .select({
        v: avg(sql<number>`(${projects.qualityData} ->> 'qualityScore')::double precision`),
      })
      .from(projects)
      .where(and(inArray(projects.projectId, projectIdList), isNotNull(projects.qualityData)));
    const fb = fallbackPrd?.v != null ? Number(fallbackPrd.v) : null;
    if (fb != null && !Number.isNaN(fb)) avgPrd = Math.round(fb);
  }

  const [storyAgg] = await d
    .select({
      avgQ: avg(sql<number>`CAST(${userStoryTable.usQualityScore} AS DOUBLE PRECISION)`),
      minQ: min(sql<number>`CAST(${userStoryTable.usQualityScore} AS DOUBLE PRECISION)`),
      cnt: count(),
    })
    .from(userStoryTable)
    .innerJoin(epicsTable, eq(userStoryTable.epicId, epicsTable.epicId))
    .where(inArray(epicsTable.projectId, projectIdList));

  const avgStory =
    storyAgg?.avgQ != null && storyAgg.cnt > 0 ? Math.round(Number(storyAgg.avgQ)) : null;
  const minStory =
    storyAgg?.minQ != null && storyAgg.cnt > 0 ? Math.round(Number(storyAgg.minQ)) : null;

  const [usGovAvgRow] = await d
    .select({
      v: avg(sql<number>`CAST(${usGovernanceTable.overallScore} AS DOUBLE PRECISION)`),
    })
    .from(usGovernanceTable)
    .where(inArray(usGovernanceTable.projectId, projectIdList));

  const avgUsGov =
    usGovAvgRow?.v != null ? Math.round(Number(usGovAvgRow.v)) : null;

  const storyTypeRows = await d
    .select({
      storyType: userStoryTable.storyType,
      avgQ: avg(sql<number>`CAST(${userStoryTable.usQualityScore} AS DOUBLE PRECISION)`),
    })
    .from(userStoryTable)
    .innerJoin(epicsTable, eq(userStoryTable.epicId, epicsTable.epicId))
    .where(
      and(
        inArray(epicsTable.projectId, projectIdList),
        isNotNull(userStoryTable.storyType),
        sql`TRIM(${userStoryTable.storyType}) <> ''`
      )
    )
    .groupBy(userStoryTable.storyType);

  const storyQualityByType = storyTypeRows
    .filter((r) => r.storyType != null)
    .filter((r) => !isExcludedStoryTypeForQualityChart(r.storyType))
    .map((r) => ({
      storyType: String(r.storyType),
      avgQuality: r.avgQ != null ? Math.round(Number(r.avgQ)) : 0,
    }))
    .sort((a, b) => b.avgQuality - a.avgQuality);

  const obsWhereParts = [
    inArray(agentObsrvTable.projectId, projectIdList),
    eq(agentObsrvTable.status, "success"),
    isNotNull(agentObsrvTable.durationSeconds),
  ];
  if (range) {
    obsWhereParts.push(gte(agentObsrvTable.createdAt, range.from));
    obsWhereParts.push(lt(agentObsrvTable.createdAt, range.to));
  }
  const obsWhere = and(...obsWhereParts);

  const obsRows = await d
    .select({
      runType: agentObsrvTable.runType,
      durationSeconds: agentObsrvTable.durationSeconds,
    })
    .from(agentObsrvTable)
    .where(obsWhere);

  const genBuckets = {
    PRD: { sum: 0, n: 0 },
    Epic: { sum: 0, n: 0 },
    Stories: { sum: 0, n: 0 },
  } as const satisfies Record<
    string,
    { sum: number; n: number }
  >;

  const genMutable: Record<
    keyof typeof genBuckets,
    { sum: number; n: number }
  > = {
    PRD: { ...genBuckets.PRD },
    Epic: { ...genBuckets.Epic },
    Stories: { ...genBuckets.Stories },
  };

  for (const row of obsRows) {
    const b = generationBucketForRunType(row.runType);
    if (!b || row.durationSeconds == null) continue;
    genMutable[b].sum += row.durationSeconds;
    genMutable[b].n += 1;
  }

  const generationTime = (["PRD", "Epic", "Stories"] as const).map((bucket) => ({
    bucket,
    avgSeconds:
      genMutable[bucket].n > 0 ? Math.round(genMutable[bucket].sum / genMutable[bucket].n) : null,
  }));

  const agentRunCount = obsRows.length;
  let automatedPercent: number | null = null;
  let hilPercent: number | null = null;
  const denom = agentRunCount + hilEventCount;
  if (denom > 0) {
    automatedPercent = Math.round((100 * agentRunCount) / denom);
    hilPercent = 100 - automatedPercent;
  }

  return {
    summary: {
      avgPrdQualityPercent: avgPrd,
      avgStoryQuality: avgStory,
      lowestStoryQuality: minStory,
      avgUsGovernanceScore: avgUsGov,
      usGovernanceRatingLabel: governanceScoreLabel(avgUsGov),
      projectCount: projectIdList.length,
      userStoriesCount: Number(storyAgg?.cnt ?? 0),
    },
    hil: { prdEdits, epicEdits, usEdits, testCaseEdits },
    generationTime,
    storyQualityByType,
    automation: { automatedPercent, hilPercent },
    productivityMultiplier: Number.isFinite(productivityMultiplier) ? productivityMultiplier : null,
    feedback: dashboardFeedback,
  };
}
