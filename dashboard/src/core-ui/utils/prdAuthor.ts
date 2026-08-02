/** Same rule as Step 3 Document Header + User Settings full name. */
export function getPrdAuthorDisplayName(profile: {
  firstName?: string | null;
  lastName?: string | null;
  displayName?: string | null;
}): string {
  const combined = `${String(profile.firstName ?? "").trim()} ${String(profile.lastName ?? "").trim()}`.trim();
  return combined || (profile.displayName?.trim() || "User");
}
