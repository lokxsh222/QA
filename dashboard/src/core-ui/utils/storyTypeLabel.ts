import type { UserStoryType } from '@shared/schema';

const VALID: UserStoryType[] = ['FE', 'BE', 'ARCH', 'INT'];

/** Matches Epic List feature naming: "FE |", "ARCH |", … */
export function isUserStoryType(t: string | undefined): t is UserStoryType {
  return !!t && (VALID as string[]).includes(t);
}

export function storyTypePrefixLabel(type: UserStoryType | undefined): string | null {
  if (!type || !isUserStoryType(type)) return null;
  return `${type} |`;
}
