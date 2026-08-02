import type { StateStorage } from 'zustand/middleware';
import { queryClient } from '@/core-api/api/queryClient';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useUserStore } from '@/core-api/redux/userStore';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useAuthStore } from '@/core-api/redux/authStore';

const JIRA_SETTINGS_KEY = 'phtnai_jira_settings';
const USER_DISPLAY_KEY = 'user-display';
const WIZARD_STORAGE_KEY = 'wizard-storage';
const ORCHESTRATION_STORAGE_KEY = 'orchestration-storage';
const AUTH_STORAGE_KEY = 'ba-qa-agent-auth';

export function userScopedStorageKey(base: string, userId: string): string {
  return `${base}:${userId}`;
}

/** localStorage adapter that namespaces persist keys by the active BA user. */
export function createUserScopedStorage(): StateStorage {
  return {
    getItem: (name) => {
      const userId = useAuthStore.getState().userId;
      if (!userId) return null;
      const scopedKey = userScopedStorageKey(name, userId);
      const scoped = localStorage.getItem(scopedKey);
      if (scoped) return scoped;
      const legacy = localStorage.getItem(name);
      if (legacy) {
        try {
          localStorage.setItem(scopedKey, legacy);
          localStorage.removeItem(name);
        } catch {
          /* ignore */
        }
        return legacy;
      }
      return null;
    },
    setItem: (name, value) => {
      const userId = useAuthStore.getState().userId;
      if (!userId) return;
      try {
        localStorage.setItem(userScopedStorageKey(name, userId), value);
      } catch {
        /* ignore */
      }
    },
    removeItem: (name) => {
      const userId = useAuthStore.getState().userId;
      try {
        localStorage.removeItem(name);
        if (userId) localStorage.removeItem(userScopedStorageKey(name, userId));
      } catch {
        /* ignore */
      }
    },
  };
}

/** Rehydrate wizard/orchestration from the current user's scoped localStorage keys. */
export async function rehydrateUserScopedStores(): Promise<void> {
  const userId = useAuthStore.getState().userId;
  if (!userId) return;
  await Promise.all([
    useWizardStore.persist.rehydrate(),
    useOrchestrationStore.persist.rehydrate(),
  ]);
}

/** Remove legacy global keys that can leak data across BA users. */
export function clearPersistedUserStorage(): void {
  try {
    localStorage.removeItem(JIRA_SETTINGS_KEY);
    localStorage.removeItem(USER_DISPLAY_KEY);
    localStorage.removeItem(WIZARD_STORAGE_KEY);
    localStorage.removeItem(ORCHESTRATION_STORAGE_KEY);
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** Drop cached API data and local profile state when the logged-in user changes. */
export function clearUserScopedClientState(): void {
  queryClient.clear();
  useUserStore.getState().resetForNewUser();
  useWizardStore.getState().resetWizard();
  useOrchestrationStore.getState().resetRun();
  clearPersistedUserStorage();
}

export function applyUserSessionProfile(user: {
  email: string;
  displayName: string;
}): void {
  const display = user.displayName?.trim() || user.email.split('@')[0] || 'User';
  const parts = display.split(/\s+/);
  useUserStore.getState().setProfile({
    firstName: parts[0] || display,
    lastName: parts.slice(1).join(' ') || '',
    email: user.email,
  });
  useUserStore.getState().setDisplayName(display);
}

export function jiraOpenUrlStorageKey(userId: string, projectId: string): string {
  return `phtnai_jira_open_url_${userId}_${projectId}`;
}
