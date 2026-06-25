import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { fetchHealth } from '@/api/health';
import { clearJiraGateSkipped } from '@/lib/jiraGate';
import { useUserStore } from '@/store/userStore';

export interface LoginResult {
  ok: boolean;
  error?: string;
  /** Result of optional `GET /health` after a successful login. */
  backendReachable?: boolean;
}

interface AuthState {
  isAuthenticated: boolean;
  hasHydrated: boolean;
  setHasHydrated: (value: boolean) => void;
  login: (email: string, password: string) => Promise<LoginResult>;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      isAuthenticated: false,
      hasHydrated: false,
      setHasHydrated: (value) => set({ hasHydrated: value }),
      login: async (email, password) => {
        const trimmed = email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
          return { ok: false, error: 'Please enter a valid email address.' };
        }
        if (password.length < 8) {
          return { ok: false, error: 'Password must be at least 8 characters.' };
        }
        await new Promise((r) => setTimeout(r, 850));
        let backendReachable: boolean | undefined;
        try {
          const h = await fetchHealth();
          backendReachable = h.ok;
        } catch {
          backendReachable = false;
        }
        set({ isAuthenticated: true });
        return { ok: true, backendReachable };
      },
      logout: () => {
        clearJiraGateSkipped();
        useUserStore.getState().resetProfile();
        set({ isAuthenticated: false });
      },
    }),
    {
      name: 'qa-agent-auth',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ isAuthenticated: state.isAuthenticated }),
      onRehydrateStorage: () => () => {
        useAuthStore.getState().setHasHydrated(true);
      },
    }
  )
);
