import { eq } from "drizzle-orm";
import { userSettingsTable } from "@shared/schema";
import { db } from "./db";

export type ExecutionAccessScope = "all" | "mine";

export type ExecutionAccess = {
  /** undefined = no owner filter (all executions) */
  listOwnerFilter: string | undefined;
  /** Can GET /api/projects/:id, repo-tree, downloads */
  canReadAny: boolean;
  /** Can PATCH, DELETE, pipeline steps (BA Lead) */
  canMutateAny: boolean;
  scope: ExecutionAccessScope;
  /** From user_settings_table.role when available */
  role: string;
};

export type ProjectOwnerFields = {
  ownerUserId?: string | null;
};

const PRIVILEGED_ROLES = new Set(["ba_lead", "admin"]);

export function isPrivilegedExecutionRole(role: string | null | undefined): boolean {
  const n = (role ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return PRIVILEGED_ROLES.has(n);
}

export async function loadUserSettingsRole(userId: string | undefined): Promise<string> {
  if (!userId || !db) return "business_analyst";
  try {
    const [row] = await db
      .select({ role: userSettingsTable.role })
      .from(userSettingsTable)
      .where(eq(userSettingsTable.userId, userId))
      .limit(1);
    return (row?.role ?? "business_analyst").trim() || "business_analyst";
  } catch {
    return "business_analyst";
  }
}

/**
 * Resolves execution list/read/mutate scope for the current request.
 * - List/read: env `BA_EXECUTIONS_ACCESS_SCOPE` (all|mine)
 * - Mutate-any: DB role `ba_lead` / `admin` in user_settings_table
 */
export async function resolveExecutionAccess(userId?: string): Promise<ExecutionAccess> {
  const raw = (process.env.BA_EXECUTIONS_ACCESS_SCOPE ?? "mine").trim().toLowerCase();
  const scope: ExecutionAccessScope = raw === "all" ? "all" : "mine";
  const role = await loadUserSettingsRole(userId);
  const canMutateAny = isPrivilegedExecutionRole(role);

  if (scope === "all") {
    return {
      listOwnerFilter: undefined,
      canReadAny: true,
      canMutateAny,
      scope,
      role,
    };
  }

  return {
    listOwnerFilter: userId,
    canReadAny: false,
    canMutateAny,
    scope,
    role,
  };
}

/** True when the user owns the execution (legacy null owner = any authenticated user). */
export function isProjectOwner(project: ProjectOwnerFields, userId: string): boolean {
  if (!project.ownerUserId) return true;
  return project.ownerUserId === userId;
}

export function canMutateProject(
  project: ProjectOwnerFields,
  userId: string,
  access: ExecutionAccess,
): boolean {
  if (access.canMutateAny) return true;
  return isProjectOwner(project, userId);
}

/** Owner filter for update/delete — omit when BA Lead can mutate any. */
export function writeOwnerFilter(userId: string, access: ExecutionAccess): string | undefined {
  return access.canMutateAny ? undefined : userId;
}
