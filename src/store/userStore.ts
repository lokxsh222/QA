import { create } from 'zustand';
import { normalizeJiraMyself, type JiraMyself } from '@/api/jiraUser';

function titleCase(s: string): string {
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function revokeBlobIfNeeded(src: string | null | undefined) {
  if (src?.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(src);
    } catch {
      /* ignore */
    }
  }
}

interface UserState {
  displayName: string;
  firstName: string;
  lastName: string;
  /** Object URL from BFF avatar bytes, or a public https URL if ever set. */
  profileImageSrc: string | null;
  /** Derive friendly name from sign-in email when Jira profile is unavailable. */
  applyLoginEmail: (email: string) => void;
  /** Populate display name from `GET /api/qa/jira/test/me` (avatar loaded separately). */
  applyJiraMyself: (me: JiraMyself | unknown) => void;
  setProfileImageSrc: (url: string | null) => void;
  resetProfile: () => void;
}

const emptyProfile = {
  displayName: '',
  firstName: '',
  lastName: '',
  profileImageSrc: null as string | null,
};

export const useUserStore = create<UserState>((set) => ({
  ...emptyProfile,
  applyLoginEmail: (email) =>
    set((state) => {
      revokeBlobIfNeeded(state.profileImageSrc);
      const localPart = email.trim().split('@')[0] ?? 'user';
      const segments = localPart
        .replace(/[^a-zA-Z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const firstName = segments[0] ? titleCase(segments[0]) : 'User';
      const lastName = segments[1] ? titleCase(segments[1]) : '';
      const displayName = segments.length >= 2 ? `${firstName} ${lastName}`.trim() : firstName;
      return { firstName, lastName, displayName, profileImageSrc: null };
    }),
  applyJiraMyself: (me) =>
    set((state) => {
      const { displayName, firstName, lastName } = normalizeJiraMyself(me);
      if (!displayName) return state;
      revokeBlobIfNeeded(state.profileImageSrc);
      return { displayName, firstName, lastName, profileImageSrc: null };
    }),
  setProfileImageSrc: (url) =>
    set((state) => {
      const prev = state.profileImageSrc;
      if (prev?.startsWith('blob:') && prev !== url) revokeBlobIfNeeded(prev);
      return { profileImageSrc: url };
    }),
  resetProfile: () =>
    set((state) => {
      revokeBlobIfNeeded(state.profileImageSrc);
      return { ...emptyProfile };
    }),
}));
