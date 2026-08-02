import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  integer,
  jsonb,
  timestamp,
  numeric,
  uuid,
  index,
} from "drizzle-orm/pg-core";
import { z } from "zod";

// ─── API shapes (unchanged for clients & FileStorage) ─────────────────────────

export interface PrdSection {
  id: string;
  title: string;
  content: string;
}

export interface ProjectAttachment {
  name: string;
  size?: number;
  url?: string;
  type: "doc" | "screenshot" | "link";
  content?: string;
}

export interface Capability {
  id: string;
  name: string;
  risk: string;
  reqCount: number;
}

export interface Epic {
  id: string;
  name: string;
  epic_definition?: string;
  priority: "Critical" | "High" | "Medium" | "Low";
  features: { id: string; name: string }[];
  estimatedStories?: number;
}

export interface AcceptanceCriteria {
  id: string;
  title: string;
  type: "positive" | "negative" | "edge";
  given: string;
  when: string;
  then: string;
}

export type UserStoryType = "FE" | "BE" | "ARCH" | "INT";

export interface UserStory {
  id: string;
  epicId: string;
  title: string;
  asA: string;
  iWant: string;
  soThat: string;
  ac: (string | AcceptanceCriteria)[];
  confidence: number;
  quality: number;
  type?: UserStoryType;
}

export interface UsGovernanceFinding {
  storyId: string;
  dimension: string;
  severity: 'critical' | 'major' | 'minor';
  issue: string;
}

export interface UsGovernanceViolationCount {
  critical: number;
  major: number;
  minor: number;
}

export interface UsGovernance {
  overallScore: number;
  passThreshold: number;
  subMetrics: {
    prdEpicCoverage: number;
    acQuality: number;
    investScore: number;
    clarityScore: number;
  };
  findings?: UsGovernanceFinding[];
  violationSummary?: {
    prdEpicCoverage: UsGovernanceViolationCount;
    acQuality: UsGovernanceViolationCount;
    investScore: UsGovernanceViolationCount;
    clarityScore: UsGovernanceViolationCount;
  };
  totalStoryCount?: number;
}

export interface JiraPayload {
  projectKey: string;
  /** Populated after Jira push when browse URL is known. */
  projectUrl?: string;
  issues: {
    type: string;
    summary: string;
    description: string;
    priority: string;
    labels: string[];
  }[];
  syncStatus: "pending" | "syncing" | "synced" | "failed";
}

export interface ProjectRepoConfig {
  id: string;
  url: string;
  branch?: string;
  label?: string;
}

export interface SelectedRepoFileRef {
  repoId: string;
  path: string;
}

export interface ProjectConfig {
  grounded: boolean;
  feStoriesOnly: boolean;
  autoGenerateAssets?: boolean;
  generateUiPrompt?: boolean;
  /** When true, run Code Reader repo scan before PRD structuring. */
  codeAwareWorkflow?: boolean;
  /** @deprecated use repos[] — kept for backward compatibility */
  repoUrl?: string;
  /** @deprecated use repos[].branch */
  repoBranch?: string;
  /** Up to 5 GitHub/Bitbucket repos for code-aware workflow. */
  repos?: ProjectRepoConfig[];
}

export interface CodeScanRepoMeta {
  id?: string;
  owner: string;
  repo: string;
  branch: string;
  file_count: number;
  truncated?: boolean;
  url?: string;
}

export interface CodeContext {
  code_scan_md: string;
  code_scan_inventory?: Record<string, string[]>;
  code_scan_repo?: CodeScanRepoMeta | null;
  code_scan_repos?: CodeScanRepoMeta[];
  selected_files: Array<string | SelectedRepoFileRef>;
  scanned_files?: Array<{
    repoId?: string;
    path: string;
    language: string;
    content?: string;
    bytes?: number;
    truncated?: boolean;
  }>;
  prior_art?: Partial<Record<"requirements" | "design" | "openapi", string>>;
  prior_art_found?: string[];
  scan_notes?: string[];
  scanned_at: string;
}

export interface CodeWorkspace {
  repoTree?: Array<{ repoId?: string; path: string; type: string }> | null;
  /** Set when repo tree is stored server-side but omitted from API payloads (large multi-repo trees). */
  repoTreeFileCount?: number | null;
  repoMeta?: CodeScanRepoMeta[] | null;
  /** Filesystem snapshot id for blob-cached repo file contents (unlimited repos; no file cap). */
  repoSnapshotId?: string | null;
  /** Per-repo tree fetch warnings (partial failures on multi-repo load). */
  repoTreeErrors?: string[] | null;
  selectedRepoFiles?: Array<string | SelectedRepoFileRef> | null;
  codeContext?: CodeContext | null;
}

// Scope Creep Interfaces
export interface ScopeCreepSession {
  sessionId: string;
  projectId: string;
  originalProjectId: string;
  sessionName: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  jiraSyncCompletedAt?: Date | null;
  newStoriesCount: number;
  existingStoriesCount: number;
}

export interface JiraSyncChange {
  syncId: string;
  projectId: string;
  jiraKey: string;
  fieldName: string;
  originalValue?: string | null;
  jiraValue?: string | null;
  syncTimestamp: Date;
  changeDetected: boolean;
}

export interface IncrementalPrdSection {
  sectionId: string;
  scopeCreepSessionId: string;
  prdSectionId: string;
  sectionName: string;
  content: string;
  isNew: boolean;
  createdAt: Date;
}

export type JiraIdMaps = {
  stories: Record<string, string>;
  epics: Record<string, string>;
};

/** Application project payload (API + FileStorage). Option B DB hydrates to this shape. */
export interface Project {
  id: string;
  name: string;
  domain: string;
  platform: string;
  description: string;
  /** Mirrors `projects.project_created_by` when using PostgreSQL. */
  createdBy?: string | null;
  /** Mirrors `projects.owner_user_id` — used for read-only UI when scope=all. */
  ownerUserId?: string | null;
  attachments: ProjectAttachment[];
  currentStep: number;
  prdSections: PrdSection[] | null;
  hldSections: PrdSection[] | null;
  capabilities: Capability[] | null;
  epics: Epic[] | null;
  stories: UserStory[] | null;
  usGovernance: UsGovernance | null;
  jiraPayload: JiraPayload | null;
  extractedText: string | null;
  uiPrompt: string | null;
  pipelineStatus: string;
  /** When the project was published (e.g. Jira sync / push). */
  projectPublished?: Date | null;
  /** End-user star rating (1–5) after Jira export. */
  userFeedbackRating?: number | null;
  /** End-user free-text feedback after Jira export. */
  userFeedbackComment?: string | null;
  config: ProjectConfig;
  createdAt: Date | null;
  qualityData?: unknown;
  ingestionStats?: unknown;
  jiraIdMaps?: JiraIdMaps;
  /** Mirrors `projects.project_status`: draft | in_progress | published (derived from pipeline + publish time). */
  projectStatus?: string | null;
  /** Jira Cloud project key this execution belongs to (e.g. TPNP). */
  jiraProjectKey?: string | null;
  /** Jira Cloud site URL for this execution (e.g. https://photontest.atlassian.net). */
  jiraSiteUrl?: string | null;
  /** Scope creep child project — cloned from a published parent. */
  isScopeCreepSession?: boolean;
  /** Parent project id when `isScopeCreepSession` is true. */
  parentProjectId?: string | null;
  /** When scope-creep child stories were last aligned from live Jira. */
  syncedFromJiraAt?: Date | null;
  /** Code-aware workflow artifacts (repo tree, scan results). */
  codeWorkspace?: CodeWorkspace | null;
}

export interface ScopeCreepJiraSnapshotRow {
  snapshotId: string;
  sessionId: string;
  projectId: string;
  jiraKey: string;
  localStoryId?: string | null;
  summary?: string | null;
  description?: string | null;
  status?: string | null;
  issueType?: string | null;
  fetchedAt: Date;
}

/** Lifecycle label for `projects.project_status`. */
export type ProjectLifecycleStatus = "draft" | "in_progress" | "published";

/** Keep DB/UI aligned: published once `project_published` is set; in progress when pipeline has run; else draft. */
export function deriveProjectLifecycleStatus(params: {
  projectPublished: Date | null | undefined;
  pipelineStatus: string | null | undefined;
}): ProjectLifecycleStatus {
  if (params.projectPublished != null) return "published";
  const ps = (params.pipelineStatus ?? "idle").trim();
  if (ps !== "idle") return "in_progress";
  return "draft";
}

// ─── US Quality Assessment Types ─────────────────────────────────────────────

export type USQAStoryRating = "excellent" | "good" | "needs_improvement" | "poor";

export interface USQAStoryEvaluation {
  storyId: string;
  epicId?: string;
  epicTitle?: string;
  storyTitle: string;
  asA?: string;
  iWant?: string;
  soThat?: string;
  ac?: string[];
  acDetails?: { id: string; text: string }[];
  rating: USQAStoryRating;
  overallScore: number; // 0-100
  dimensions: {
    completeness: number;
    clarity: number;
    epicFit: number;
    /** @deprecated Renamed to epicFit — present on older assessment results */
    requirementCoverage?: number;
    acQuality: number;
    prdAlignment: number;
  };
  gaps: string[];
  suggestions: string[];
  improvedVersion?: {
    asA: string;
    iWant: string;
    soThat: string;
    suggestedAC: string[];
    /** Projected quality score if the rewritten story were assessed (0–100). */
    estimatedScore?: number;
    estimatedRating?: USQAStoryRating;
  };
}

export interface USQAEpicGroup {
  epicId: string;
  epicTitle: string;
  stories: USQAStoryEvaluation[];
  avgScore?: number;
}

export interface USQAAssessmentResult {
  projectName: string;
  domain: string;
  totalStories: number;
  totalEpics: number;
  overallScore: number;
  passThreshold: number;
  ratingDistribution: {
    excellent: number;
    good: number;
    needs_improvement: number;
    poor: number;
  };
  dimensionAverages: {
    completeness: number;
    clarity: number;
    epicFit: number;
    /** @deprecated Renamed to epicFit — present on older assessment results */
    requirementCoverage?: number;
    acQuality: number;
    prdAlignment: number;
  };
  storyEvaluations: USQAStoryEvaluation[];
  /** Epic → stories hierarchy from Excel parse (preferred for UI grouping). */
  epicGroups?: USQAEpicGroup[];
  parseWarnings?: string[];
  parseStats?: {
    excelDataRows: number;
    storyTitleRows?: number;
    storiesExtracted: number;
    acRows?: number;
    epicsExtracted: number;
    skippedRows?: number;
  };
  executiveSummary: string;
  topGaps: string[];
  topRecommendations: string[];
  assessedAt: string;
}

const projectAttachmentSchema = z.object({
  name: z.string(),
  size: z.number().optional(),
  url: z.string().optional(),
  type: z.enum(["doc", "screenshot", "link"]),
  content: z.string().optional(),
});

export const insertProjectSchema = z.object({
  name: z.string(),
  domain: z.string(),
  platform: z.string(),
  description: z.string(),
  /** Stored as `project_created_by`; PRD `prd_created_by` follows this when set. */
  createdBy: z.string().max(512).optional(),
  attachments: z.array(projectAttachmentSchema).optional().default([]),
  config: z
    .object({
      grounded: z.boolean(),
      feStoriesOnly: z.boolean(),
      autoGenerateAssets: z.boolean().optional().default(true),
      generateUiPrompt: z.boolean().optional().default(false),
      codeAwareWorkflow: z.boolean().optional(),
      repoUrl: z.string().max(2048).optional(),
      repoBranch: z.string().max(256).optional(),
      repos: z
        .array(
          z.object({
            id: z.string().max(64),
            url: z.string().max(2048),
            branch: z.string().max(256).optional(),
            label: z.string().max(256).optional(),
          }),
        )
        .optional(),
    })
    .optional()
    .default({
      grounded: true,
      feStoriesOnly: false,
      autoGenerateAssets: true,
      generateUiPrompt: false,
    }),
  /** Jira Cloud project key selected at setup (push target). */
  jiraProjectKey: z.string().max(32).optional(),
  /** Jira Cloud site URL selected at setup (e.g. https://photon.atlassian.net). */
  jiraSiteUrl: z.string().max(256).optional(),
});

export type InsertProject = z.infer<typeof insertProjectSchema>;

// ─── Option B — Azure normalized tables ────────────────────────────────────

export const projects = pgTable("projects", {
  projectId: uuid("project_id").primaryKey().defaultRandom(),
  projectName: text("project_name").notNull(),
  projectDomain: text("project_domain").notNull(),
  projectPlatform: text("project_platform").notNull(),
  projectDescription: text("project_description").notNull(),
  projectCreatedBy: text("project_created_by"),
  ownerUserId: uuid("owner_user_id").references(() => usersTable.userId, { onDelete: "set null" }),
  projectCreatedAt: timestamp("project_created_at").defaultNow(),
  projectStatus: text("project_status").default("draft"),
  projectPublished: timestamp("project_published"),
  userFeedbackRating: integer("user_feedback_rating"),
  userFeedbackComment: text("user_feedback_comment"),
  attachments: jsonb("attachments").$type<ProjectAttachment[]>().default(sql`'[]'::jsonb`),
  currentStep: integer("current_step").notNull().default(1),
  config: jsonb("config")
    .$type<ProjectConfig>()
    .default(
      sql`'{"grounded":true,"feStoriesOnly":false,"autoGenerateAssets":true,"generateUiPrompt":false,"codeAwareWorkflow":false}'::jsonb`
    ),
  codeWorkspace: jsonb("code_workspace").$type<CodeWorkspace | null>(),
  extractedText: text("extracted_text"),
  pipelineStatus: text("pipeline_status").notNull().default("idle"),
  uiPrompt: text("ui_prompt"),
  jiraPayload: jsonb("jira_payload").$type<JiraPayload | null>(),
  /** Jira Cloud project key this BA execution is grouped under (e.g. TPNP). */
  jiraProjectKey: text("jira_project_key"),
  /** Jira Cloud site URL (e.g. https://photontest.atlassian.net). */
  jiraSiteUrl: text("jira_site_url"),
  qualityData: jsonb("quality_data").$type<unknown>(),
  hldContent: jsonb("hld_content").$type<PrdSection[] | null>(),
  ingestionStats: jsonb("ingestion_stats").$type<unknown>(),
  jiraIdMaps: jsonb("jira_id_maps").$type<JiraIdMaps | null>(),
  // Scope creep fields
  isScopeCreepSession: integer("is_scope_creep_session").default(0),
  parentProjectId: uuid("parent_project_id").references(() => projects.projectId, { onDelete: "set null" }),
  syncedFromJiraAt: timestamp("synced_from_jira_at"),
}, (t) => ({
  idxProjectsOwnerJiraKey: index("idx_projects_owner_jira_key").on(t.ownerUserId, t.jiraProjectKey),
}));

// Demo Projects table - stores hardcoded demo/sample projects for Demo Section
export const demoProjects = pgTable("demo_projects", {
  demoProjectId: uuid("demo_project_id").primaryKey().defaultRandom(),
  originalProjectId: uuid("original_project_id"),
  demoProjectName: text("demo_project_name").notNull(),
  demoProjectDomain: text("demo_project_domain").notNull(),
  demoProjectPlatform: text("demo_project_platform").notNull(),
  demoProjectDescription: text("demo_project_description").notNull(),
  demoProjectCreatedBy: text("demo_project_created_by"),
  demoProjectCreatedAt: timestamp("demo_project_created_at").defaultNow(),
  demoProjectStatus: text("demo_project_status").default("Completed"),
  demoProjectPublished: timestamp("demo_project_published").defaultNow(),
  demoPipelineStatus: text("demo_pipeline_status").default("jira_synced"),
  demoJiraProjectKey: text("demo_jira_project_key"),
  demoJiraSiteUrl: text("demo_jira_site_url"),
  demoOrder: integer("demo_order").default(0),
  isActive: integer("is_active").default(1).notNull(),
}, (t) => ({
  idxDemoProjectsActiveOrder: index("idx_demo_projects_active_order").on(t.isActive, t.demoOrder),
}));

// Demo Project Sessions table - tracks user interactions with demo projects
export const demoProjectSessions = pgTable("demo_project_sessions", {
  sessionId: uuid("session_id").primaryKey().defaultRandom(),
  demoProjectId: uuid("demo_project_id").notNull().references(() => demoProjects.demoProjectId, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  userEmail: text("user_email"),
  currentStep: integer("current_step"),  // Nullable - let project's natural state determine
  highestCompletedStep: integer("highest_completed_step"),  // Nullable - let project's natural state determine
  sessionData: jsonb("session_data").$type<Record<string, any> | null>(),
  lastAccessedAt: timestamp("last_accessed_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at").default(sql`NOW() + INTERVAL '24 hours'`),
  isActive: integer("is_active").default(1).notNull(),
}, (t) => ({
  idxDemoSessionsUserDemo: index("idx_demo_sessions_user_demo").on(t.userId, t.demoProjectId),
  idxDemoSessionsExpiry: index("idx_demo_sessions_expiry").on(t.expiresAt, t.isActive),
  idxDemoSessionsUserActive: index("idx_demo_sessions_user_active").on(t.userId, t.isActive),
}));

export const prdTable = pgTable("prd_table", {
  prdId: uuid("prd_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  prdVersion: integer("prd_version").default(1),
  prdContent: jsonb("prd_content").$type<PrdSection[] | null>(),
  prdQualityScore: numeric("prd_quality_score", { precision: 5, scale: 2 }),
  prdEditCount: integer("prd_edit_count").default(0),
  prdCreatedBy: text("prd_created_by"),
  prdCreatedAt: timestamp("prd_created_at").defaultNow(),
}, (t) => ({
  idxPrdProjectId: index("idx_prd_project_id").on(t.projectId),
}));

export const capabilitiesTable = pgTable("capabilities_table", {
  capId: uuid("cap_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  legacyCapId: text("legacy_cap_id"),
  capName: text("cap_name").notNull(),
  capRisk: text("cap_risk"),
  capReqCount: integer("cap_req_count"),
}, (t) => ({
  idxCapProjectId: index("idx_cap_project_id").on(t.projectId),
}));

export const epicsTable = pgTable("epics_table", {
  epicId: uuid("epic_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  prdId: uuid("prd_id").references(() => prdTable.prdId, { onDelete: "set null" }),
  legacyEpicId: text("legacy_epic_id"),
  epicTitle: text("epic_title").notNull(),
  epicDescription: text("epic_description"),
  epicPriority: text("epic_priority"),
  epicFeatures: jsonb("epic_features").$type<{ id: string; name: string }[] | null>(),
  epicEditCount: integer("epic_edit_count").default(0),
  timeStamp: timestamp("time_stamp", { withTimezone: true }),
}, (t) => ({
  idxEpicProjectId: index("idx_epic_project_id").on(t.projectId),
}));

export const userStoryTable = pgTable("user_story_table", {
  usId: uuid("us_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").references(() => projects.projectId, { onDelete: "cascade" }),
  epicId: uuid("epic_id")
    .notNull()
    .references(() => epicsTable.epicId, { onDelete: "cascade" }),
  legacyStoryId: text("legacy_story_id"),
  usTitle: text("us_title").notNull(),
  usAsA: text("us_as_a"),
  usIWant: text("us_i_want"),
  usSoThat: text("us_so_that"),
  usQualityScore: numeric("us_quality_score", { precision: 5, scale: 2 }),
  usConfidence: numeric("us_confidence", { precision: 3, scale: 2 }),
  usEditCount: integer("us_edit_count").default(0),
  usJiraId: text("us_jira_id"),
  storyType: text("story_type"),
  // Scope creep fields
  isIncremental: integer("is_incremental").default(0),
  scopeCreepSessionId: uuid("scope_creep_session_id"),
}, (t) => ({
  idxUsProjectId: index("idx_us_project_id").on(t.projectId),
  idxUsEpicId: index("idx_us_epic_id").on(t.epicId),
}));

export const acceptanceCriteriaTable = pgTable("acceptance_criteria_table", {
  acId: uuid("ac_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").references(() => projects.projectId, { onDelete: "cascade" }),
  usId: uuid("us_id")
    .notNull()
    .references(() => userStoryTable.usId, { onDelete: "cascade" }),
  legacyAcId: text("legacy_ac_id"),
  acTitle: text("ac_title").notNull(),
  acType: text("ac_type"),
  acGiven: text("ac_given"),
  acWhen: text("ac_when"),
  acThen: text("ac_then"),
  acEditCount: integer("ac_edit_count").default(0),
}, (t) => ({
  idxAcProjectId: index("idx_ac_project_id").on(t.projectId),
  idxAcUsId: index("idx_ac_us_id").on(t.usId),
}));

export const jiraMappingsTable = pgTable("jira_mappings_table", {
  mainId: uuid("main_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  internalId: uuid("internal_id").notNull(),
  entityType: text("entity_type").notNull(),
  jiraId: text("jira_id").notNull(),
  jiraUrl: text("jira_url"),
  syncedAt: timestamp("synced_at").defaultNow(),
}, (t) => ({
  idxJiraProjectId: index("idx_jira_project_id").on(t.projectId),
}));

export const agentObsrvTable = pgTable("agent_obsrv_table", {
  runId: uuid("run_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").references(() => projects.projectId, { onDelete: "set null" }),
  targetType: text("target_type"),
  runType: text("run_type"),
  status: text("status"),
  input: jsonb("input").$type<unknown>(),
  output: jsonb("output").$type<unknown>(),
  durationSeconds: integer("duration_seconds"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  idxObsrvProjectId: index("idx_obsrv_project_id").on(t.projectId),
}));

export const editHistoryTable = pgTable("edit_history_table", {
  editId: uuid("edit_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").references(() => projects.projectId, { onDelete: "set null" }),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(),
  fieldName: text("field_name"),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  editedBy: text("edited_by"),
  editSource: text("edit_source"),
  editedAt: timestamp("edited_at").defaultNow(),
}, (t) => ({
  idxEditProjectId: index("idx_edit_project_id").on(t.projectId),
  idxEditEntityId: index("idx_edit_entity_id").on(t.entityId),
}));

export const usGovernanceTable = pgTable("us_governance_table", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  overallScore: integer("overall_score"),
  passThreshold: integer("pass_threshold"),
  prdEpicCoverage: integer("prd_epic_coverage"),
  acQuality: integer("ac_quality"),
  investScore: integer("invest_score"),
  clarityScore: integer("clarity_score"),
  findings: jsonb("findings"),
  violationSummary: jsonb("violation_summary"),
  totalStoryCount: integer("total_story_count"),
}, (t) => ({
  idxUsGovProjectId: index("idx_usgov_project_id").on(t.projectId),
}));

/** Single-row style KPI config for dashboard (e.g. productivity multiplier). */
export const dashboardSettingsTable = pgTable("dashboard_settings", {
  settingsId: uuid("settings_id").primaryKey().defaultRandom(),
  productivityMultiplier: numeric("productivity_multiplier", { precision: 12, scale: 2 })
    .notNull()
    .default("160"),
  /** Optional link to a project; populate when dashboard feedback is scoped per project. */
  projectId: uuid("project_id").references(() => projects.projectId, { onDelete: "set null" }),
  /** Average user feedback score (e.g. 1–5); logic to populate TBD. */
  averageFeedback: numeric("average_feedback", { precision: 5, scale: 2 }),
  /** Latest qualitative feedback text; logic to populate TBD. */
  latestUserFeedback: text("latest_user_feedback"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// ─── Authentication Tables ─────────────────────────────────────────────────────

/** Stores registered user accounts with hashed passwords. */
export const usersTable = pgTable("users_table", {
  userId: uuid("user_id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"),
  displayName: text("display_name").notNull(),
  authProvider: text("auth_provider").notNull().default("local"),
  jiraAccountId: text("jira_account_id").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  isActive: integer("is_active").notNull().default(1),
});

/** Stores user session activity: login, logout, forgot-password events with timestamps. */
export const userSessionsTable = pgTable("user_sessions_table", {
  sessionId: uuid("session_id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => usersTable.userId, { onDelete: "cascade" }),
  eventType: text("event_type").notNull(), // 'login' | 'logout' | 'forgot_password'
  loginAt: timestamp("login_at", { withTimezone: true }),
  logoutAt: timestamp("logout_at", { withTimezone: true }),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
  idxSessionUserId: index("idx_session_user_id").on(t.userId),
  idxSessionEventType: index("idx_session_event_type").on(t.eventType),
}));

// ─── User Settings & Jira Auth Tables ──────────────────────────────────────────

/** Stores user profile settings (first name, last name, role, profile image). One row per user. */
export const userSettingsTable = pgTable("user_settings_table", {
  settingId: uuid("setting_id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => usersTable.userId, { onDelete: "cascade" }),
  firstName: text("first_name"),
  lastName: text("last_name"),
  role: text("role").default("business_analyst"),
  profileImageUrl: text("profile_image_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
  idxUserSettingsUserId: index("idx_user_settings_user_id").on(t.userId),
}));

/** Stores Jira authentication settings per user. One row per user. */
export const jiraAuthSettingsTable = pgTable("jira_auth_settings_table", {
  jiraSettingId: uuid("jira_setting_id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => usersTable.userId, { onDelete: "cascade" }),
  authType: text("auth_type").default("api_token"),
  jiraBaseUrl: text("jira_base_url"),
  jiraEmail: text("jira_email"),
  jiraApiTokenHash: text("jira_api_token_hash"),
  jiraCloudId: text("jira_cloud_id"),
  oauthAccessTokenEnc: text("oauth_access_token_enc"),
  oauthRefreshTokenEnc: text("oauth_refresh_token_enc"),
  oauthExpiresAt: timestamp("oauth_expires_at", { withTimezone: true }),
  projectKey: text("project_key"),
  connectionStatus: text("connection_status").default("not_connected"),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (t) => ({
  idxJiraAuthUserId: index("idx_jira_auth_user_id").on(t.userId),
}));

// ─── Scope Creep Tables ────────────────────────────────────────────────────

export const scopeCreepSessions = pgTable("scope_creep_sessions", {
  sessionId: uuid("session_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  originalProjectId: uuid("original_project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  sessionName: text("session_name").notNull(),
  status: text("status").notNull().default("draft"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  jiraSyncCompletedAt: timestamp("jira_sync_completed_at"),
  newStoriesCount: integer("new_stories_count").default(0),
  existingStoriesCount: integer("existing_stories_count").default(0),
}, (t) => ({
  idxScopeCreepOriginalProject: index("idx_scope_creep_sessions_original_project").on(t.originalProjectId),
}));

export const jiraSyncHistory = pgTable("jira_sync_history", {
  syncId: uuid("sync_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  jiraKey: text("jira_key").notNull(),
  fieldName: text("field_name").notNull(),
  originalValue: text("original_value"),
  jiraValue: text("jira_value"),
  syncTimestamp: timestamp("sync_timestamp").defaultNow(),
  changeDetected: integer("change_detected").notNull().default(0),
}, (t) => ({
  idxJiraSyncProjectChange: index("idx_jira_sync_history_project_change").on(t.projectId, t.changeDetected),
}));

export const scopeCreepJiraSnapshot = pgTable("scope_creep_jira_snapshot", {
  snapshotId: uuid("snapshot_id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id")
    .notNull()
    .references(() => scopeCreepSessions.sessionId, { onDelete: "cascade" }),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.projectId, { onDelete: "cascade" }),
  jiraKey: text("jira_key").notNull(),
  localStoryId: text("local_story_id"),
  summary: text("summary"),
  description: text("description"),
  status: text("status"),
  issueType: text("issue_type"),
  fetchedAt: timestamp("fetched_at").defaultNow(),
}, (t) => ({
  idxScopeCreepJiraSnapshotSession: index("idx_scope_creep_jira_snapshot_session").on(t.sessionId),
  idxScopeCreepJiraSnapshotProject: index("idx_scope_creep_jira_snapshot_project").on(t.projectId),
}));

export const incrementalPrdSections = pgTable("incremental_prd_sections", {
  sectionId: uuid("section_id").primaryKey().defaultRandom(),
  scopeCreepSessionId: uuid("scope_creep_session_id")
    .notNull()
    .references(() => scopeCreepSessions.sessionId, { onDelete: "cascade" }),
  prdSectionId: text("prd_section_id").notNull(),
  sectionName: text("section_name").notNull(),
  content: text("content").notNull(),
  isNew: integer("is_new").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  idxIncrementalPrdSession: index("idx_incremental_prd_sections_session").on(t.scopeCreepSessionId),
}));
