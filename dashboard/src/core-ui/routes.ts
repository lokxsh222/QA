import { APP_BASE } from '@/core-ui/utils/appBase';

function stripAppBase(path: string): string {
  if (!APP_BASE || !path.startsWith(APP_BASE)) return path;
  const stripped = path.slice(APP_BASE.length);
  return stripped.startsWith('/') ? stripped : `/${stripped}`;
}

/** True when the user is on a scope creep wizard route (not Execute Workflow). */
export function isScopeCreepWorkflowPath(location: string): boolean {
  const path = stripAppBase(location);
  return path.startsWith('/scope-creep-workflow/') || path.startsWith('/scope-creep/');
}

/** Wizard shell route for a project — scope creep uses a dedicated URL so sidebar + shell stay correct. */
export function workflowPathForProject(
  projectId: string,
  isScopeCreep: boolean,
): string {
  return isScopeCreep ? `/scope-creep-workflow/${projectId}` : `/workflow/${projectId}`;
}
