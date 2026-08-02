import { create } from 'zustand';
import {
  applyUserSessionProfile,
  clearUserScopedClientState,
  rehydrateUserScopedStores,
} from '@/core-ui/auth/authSessionSync';
import {
  apiFetchInit,
  clearStoredJiraAccessToken,
  getLastJiraEmail,
  getStoredJiraAccessToken,
  parseApiJson,
  setLastJiraEmail,
  setActiveJiraAccountId,
  setStoredJiraAccessToken,
} from '@/core-api/api/axiosInstance';
import { setJiraGatePassed, setJiraSkipped, readJiraSkipped } from '@/core-ui/utils/jiraConnectGate';

interface AuthUser {
  userId: string;
  email: string;
  displayName: string;
  authProvider?: string;
  jiraAccountId?: string | null;
  jiraConnected?: boolean;
}

interface AuthState {
  isLoggedIn: boolean;
  email: string | null;
  userId: string | null;
  displayName: string;
  authProvider: string | null;
  jiraAccountId: string | null;
  jiraConnected: boolean;
  jiraSkipped: boolean;
  jiraAccessToken: string | null;
  login: (
    email: string,
    password: string,
    jiraSiteUrl?: string,
  ) => Promise<{ ok: boolean; redirectUrl?: string; jiraConnected?: boolean; message?: string }>;
  signUp: (email: string, password: string, displayName?: string) => Promise<{ ok: boolean; jiraConnected?: boolean; message?: string }>;
  /** Create account only — clears session so user signs in on the next screen. */
  registerAccount: (email: string, password: string, displayName?: string) => Promise<{ ok: boolean; message?: string }>;
  localLogin: (email: string, password: string) => Promise<{ ok: boolean; jiraConnected?: boolean; message?: string }>;
  resetPassword: (email: string, newPassword: string) => Promise<{ ok: boolean; message?: string }>;
  completeLoginFromToken: (token: string) => Promise<boolean>;
  loadSession: () => Promise<boolean>;
  setSession: (user: AuthUser) => void;
  prepareForOAuthLogin: () => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  isLoggedIn: false,
  email: null,
  userId: null,
  displayName: 'User',
  authProvider: null,
  jiraAccountId: null,
  jiraConnected: false,
  jiraSkipped: readJiraSkipped(),
  jiraAccessToken: null,

  setSession: (user: AuthUser) => {
    const prevUserId = get().userId;
    if (prevUserId && prevUserId !== user.userId) {
      clearUserScopedClientState();
    }
    set({
      isLoggedIn: true,
      email: user.email,
      userId: user.userId,
      displayName: user.displayName || user.email.split('@')[0] || 'User',
      authProvider: user.authProvider ?? 'jira',
      jiraAccountId: user.jiraAccountId ?? null,
      jiraConnected: user.jiraConnected === true,
    });
    setActiveJiraAccountId(user.jiraAccountId ?? null);
    applyUserSessionProfile(user);
    void rehydrateUserScopedStores();
  },

  completeLoginFromToken: async (token: string) => {
    try {
      clearUserScopedClientState();
      await fetch('/api/auth/clear-session', apiFetchInit()).catch(() => {});
      setStoredJiraAccessToken(token);
      set({ jiraAccessToken: token, jiraConnected: true, isLoggedIn: true });

      const res = await fetch('/api/auth/jira/me', apiFetchInit());
      if (!res.ok) {
        let message = 'Sign-in failed. Please try again.';
        try {
          const errBody = await parseApiJson<{ message?: string }>(res);
          if (errBody.message) message = errBody.message;
        } catch {
          /* ignore */
        }
        clearStoredJiraAccessToken();
        set({
          jiraAccessToken: null,
          jiraConnected: false,
          isLoggedIn: false,
          email: null,
          userId: null,
        });
        throw new Error(message);
      }
      const data = await res.json();
      get().setSession({
        userId: data.userId,
        email: data.email,
        displayName: data.displayName,
        authProvider: 'jira',
        jiraAccountId: data.jiraAccountId ?? null,
        jiraConnected: true,
      });
      setJiraSkipped(false);
      setStoredJiraAccessToken(token, data.jiraAccountId ?? null);
      set({ jiraAccessToken: token, isLoggedIn: true, jiraSkipped: false });
      if (data.email) setLastJiraEmail(data.email);
      return true;
    } catch (e) {
      clearStoredJiraAccessToken();
      set({ jiraAccessToken: null, isLoggedIn: false });
      if (e instanceof Error) throw e;
      return false;
    }
  },

  loadSession: async () => {
    const restoreJiraBearerForEmail = async (
      email: string,
      jiraAccountId?: string | null,
    ): Promise<void> => {
      if (getStoredJiraAccessToken()) return;
      try {
        const restoreRes = await fetch(
          '/api/auth/jira/restore-session',
          apiFetchInit({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email.trim().toLowerCase() }),
          }),
        );
        if (!restoreRes.ok) return;
        const data = await parseApiJson<{ accessToken?: string; jiraAccountId?: string | null }>(
          restoreRes,
        );
        const token = data.accessToken?.trim();
        if (!token) return;
        setStoredJiraAccessToken(token, data.jiraAccountId ?? jiraAccountId ?? null);
        set({ jiraAccessToken: token, jiraConnected: true });
      } catch {
        /* non-fatal — server-side Jira APIs still work via DB token */
      }
    };

    const tryRestoreFromDb = async (emailHint?: string): Promise<boolean> => {
      const lastEmail = emailHint?.trim().toLowerCase() || getLastJiraEmail();
      if (!lastEmail) return false;
      try {
        const restoreRes = await fetch(
          '/api/auth/jira/restore-session',
          apiFetchInit({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: lastEmail }),
          }),
        );
        if (!restoreRes.ok) return false;
        const data = await parseApiJson<{ accessToken?: string }>(restoreRes);
        if (!data.accessToken?.trim()) return false;
        return get().completeLoginFromToken(data.accessToken.trim());
      } catch {
        return false;
      }
    };

    try {
      const stored = getStoredJiraAccessToken();
      if (stored) {
        const fromBearer = await get().completeLoginFromToken(stored);
        if (fromBearer) return true;
        clearStoredJiraAccessToken();
      }

      const restored = await tryRestoreFromDb();
      if (restored) return true;

      const res = await fetch('/api/auth/me', apiFetchInit());
      if (res.ok) {
        const data = await res.json();
        get().setSession(data);
        set({ jiraSkipped: readJiraSkipped() });
        if (data.jiraConnected === true && typeof data.email === 'string') {
          await restoreJiraBearerForEmail(data.email, data.jiraAccountId ?? null);
        }
        return true;
      }

      set({
        isLoggedIn: false,
        email: null,
        userId: null,
        displayName: 'User',
        authProvider: null,
        jiraAccountId: null,
        jiraConnected: false,
        jiraAccessToken: null,
      });
      return false;
    } catch {
      const stored = getStoredJiraAccessToken();
      if (stored) {
        return get().completeLoginFromToken(stored);
      }
      return false;
    }
  },

  prepareForOAuthLogin: () => {
    clearUserScopedClientState();
    clearStoredJiraAccessToken();
    set({
      isLoggedIn: false,
      email: null,
      userId: null,
      displayName: 'User',
      authProvider: null,
      jiraAccountId: null,
      jiraConnected: false,
      jiraAccessToken: null,
    });
  },

  login: async (email: string, password: string, jiraSiteUrl?: string) => {
    try {
      const normalizedEmail = email.trim().toLowerCase();
      get().prepareForOAuthLogin();
      await fetch('/api/auth/clear-session', apiFetchInit()).catch(() => {});

      const res = await fetch('/api/auth/login', apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          email: normalizedEmail,
          password,
          jiraSiteUrl: jiraSiteUrl?.trim().replace(/\/$/, '') || undefined,
        }),
      }));
      const data = await parseApiJson<{
        oauth?: boolean;
        redirectUrl?: string;
        message?: string;
      }>(res);
      if (res.ok && data.oauth === true && data.redirectUrl) {
        return { ok: true, redirectUrl: data.redirectUrl };
      }
      return { ok: false, message: data.message || 'Could not start sign-in' };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Network error. Please try again.';
      if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) {
        return {
          ok: false,
          message:
            'Cannot reach the BA server. From the repo root run: bash start_ui.sh — then open http://localhost:8080',
        };
      }
      return { ok: false, message: msg };
    }
  },

  signUp: async (email: string, password: string, displayName?: string) => {
    try {
      const res = await fetch('/api/auth/signup', apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, displayName }),
      }));
      const data = await res.json();
      if (res.ok) {
        setJiraGatePassed(false);
        get().setSession({
          userId: data.userId,
          email: data.email,
          displayName: data.displayName,
          authProvider: data.authProvider,
          jiraAccountId: data.jiraAccountId ?? null,
          jiraConnected: data.jiraConnected === true,
        });
        return { ok: true, jiraConnected: data.jiraConnected === true };
      }
      return { ok: false, message: data.message || 'Sign up failed' };
    } catch {
      return { ok: false, message: 'Network error. Please try again.' };
    }
  },

  registerAccount: async (email: string, password: string, displayName?: string) => {
    try {
      const res = await fetch('/api/auth/signup', apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, displayName }),
      }));
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, message: data.message || 'Sign up failed' };
      }
      await fetch('/api/auth/logout', apiFetchInit({ method: 'POST' })).catch(() => {});
      await fetch('/api/auth/clear-session', apiFetchInit()).catch(() => {});
      clearStoredJiraAccessToken();
      setJiraGatePassed(false);
      setJiraSkipped(false);
      set({
        isLoggedIn: false,
        email: null,
        userId: null,
        displayName: 'User',
        authProvider: null,
        jiraAccountId: null,
        jiraConnected: false,
        jiraAccessToken: null,
      });
      return { ok: true };
    } catch {
      return { ok: false, message: 'Network error. Please try again.' };
    }
  },

  localLogin: async (email: string, password: string) => {
    try {
      const res = await fetch('/api/auth/local-login', apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      }));
      const data = await res.json();
      if (res.ok) {
        setJiraGatePassed(false);
        get().setSession({
          userId: data.userId,
          email: data.email,
          displayName: data.displayName,
          authProvider: data.authProvider,
          jiraAccountId: data.jiraAccountId ?? null,
          jiraConnected: data.jiraConnected === true,
        });
        if (data.jiraConnected === true && typeof data.email === 'string') {
          try {
            const restoreRes = await fetch(
              '/api/auth/jira/restore-session',
              apiFetchInit({
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: data.email.trim().toLowerCase() }),
              }),
            );
            if (restoreRes.ok) {
              const restored = await parseApiJson<{
                accessToken?: string;
                jiraAccountId?: string | null;
              }>(restoreRes);
              const token = restored.accessToken?.trim();
              if (token) {
                setStoredJiraAccessToken(
                  token,
                  restored.jiraAccountId ?? data.jiraAccountId ?? null,
                );
                set({ jiraAccessToken: token, jiraConnected: true });
              }
            }
          } catch {
            /* non-fatal */
          }
        }
        return { ok: true, jiraConnected: data.jiraConnected === true };
      }
      return { ok: false, message: data.message || 'Sign in failed' };
    } catch {
      return { ok: false, message: 'Network error. Please try again.' };
    }
  },

  resetPassword: async (email: string, newPassword: string) => {
    try {
      const res = await fetch('/api/auth/forgot-password', apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, newPassword }),
      }));
      const data = await res.json();
      if (res.ok) {
        return { ok: true };
      }
      return { ok: false, message: data.message || 'Password reset failed' };
    } catch {
      return { ok: false, message: 'Network error. Please try again.' };
    }
  },

  logout: () => {
    try {
      const { jiraAccountId, email } = get();
      if (jiraAccountId) {
        sessionStorage.setItem('ba_last_jira_account_id', jiraAccountId);
      }
      if (email) setLastJiraEmail(email);
    } catch {
      /* ignore */
    }
    clearStoredJiraAccessToken();
    setJiraGatePassed(false);
    setJiraSkipped(false);
    fetch('/api/auth/logout', apiFetchInit({ method: 'POST' })).catch(() => {});
    fetch('/api/auth/clear-session', apiFetchInit()).catch(() => {});
    clearUserScopedClientState();
    set({
      isLoggedIn: false,
      email: null,
      userId: null,
      displayName: 'User',
      authProvider: null,
      jiraAccountId: null,
      jiraConnected: false,
      jiraSkipped: false,
      jiraAccessToken: null,
    });
  },
}));
