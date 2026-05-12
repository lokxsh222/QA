import { create } from 'zustand';

function titleCase(s: string): string {
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

interface UserState {
  displayName: string;
  firstName: string;
  lastName: string;
  profileImageDataUrl: string | null;
  /** Derive friendly name from sign-in email (demo — replace with API profile later). */
  applyLoginEmail: (email: string) => void;
}

export const useUserStore = create<UserState>((set) => ({
  displayName: 'arpit.dixit',
  firstName: 'Arpit',
  lastName: 'Dixit',
  profileImageDataUrl: null,
  applyLoginEmail: (email) => {
    const localPart = email.trim().split('@')[0] ?? 'user';
    const segments = localPart
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const firstName = segments[0] ? titleCase(segments[0]) : 'User';
    const lastName = segments[1] ? titleCase(segments[1]) : '';
    const displayName = segments.length >= 2 ? `${firstName} ${lastName}`.trim() : firstName;
    set({
      firstName,
      lastName,
      displayName,
    });
  },
}));
