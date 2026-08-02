import { create } from 'zustand';
import type { UserRole } from '@/core-ui/constants/userRoles';

interface UserState {
  displayName: string;
  firstName: string;
  lastName: string;
  email: string;
  role: UserRole;
  profileImageDataUrl: string | null;
  setDisplayName: (name: string) => void;
  setProfile: (patch: Partial<Pick<UserState, 'firstName' | 'lastName' | 'email' | 'role' | 'profileImageDataUrl'>>) => void;
  resetForNewUser: () => void;
  applySavedProfile: (data: {
    firstName: string;
    lastName: string;
    email: string;
    role: UserRole;
    profileImageDataUrl: string | null;
  }) => void;
}

function fullNameFromParts(first: string, last: string): string {
  const s = `${first} ${last}`.trim();
  return s || 'User';
}

/** In-memory profile only — identity comes from /api/auth/me per session. */
export const useUserStore = create<UserState>()((set) => ({
  displayName: 'User',
  firstName: '',
  lastName: '',
  email: '',
  role: 'business_analyst' as UserRole,
  profileImageDataUrl: null,

  setDisplayName: (name: string) => set({ displayName: name || 'User' }),

  setProfile: (patch) => set(patch),

  resetForNewUser: () =>
    set({
      displayName: 'User',
      firstName: '',
      lastName: '',
      email: '',
      role: 'business_analyst' as UserRole,
      profileImageDataUrl: null,
    }),

  applySavedProfile: (data) => {
    set({
      firstName: data.firstName,
      lastName: data.lastName,
      email: data.email,
      role: data.role,
      profileImageDataUrl: data.profileImageDataUrl,
      displayName: fullNameFromParts(data.firstName, data.lastName),
    });
  },
}));
