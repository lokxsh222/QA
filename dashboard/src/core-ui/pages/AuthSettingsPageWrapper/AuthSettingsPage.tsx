import React, { useState, useEffect } from 'react';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { cn } from '@/core-ui/utils/utils';
import { useAuthStore } from '@/core-api/redux/authStore';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import { queryClient } from '@/core-api/api/queryClient';
import { projectListKey } from '@/core-api/api/queryKeys';
import { setJiraSkipped } from '@/core-ui/utils/jiraConnectGate';

type ConnectionState = 'not_connected' | 'connected';

export function AuthSettingsPage() {
  const [jiraBaseUrl, setJiraBaseUrl] = useState('');
  const [jiraEmail, setJiraEmail] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [connection, setConnection] = useState<ConnectionState>('not_connected');
  const [inlineMessage, setInlineMessage] = useState<'idle' | 'success' | 'failed'>('idle');
  const [busy, setBusy] = useState(false);
  const [jiraProfileEmail, setJiraProfileEmail] = useState<string | null>(null);
  const userId = useAuthStore((s) => s.userId);
  const sessionEmail = useAuthStore((s) => s.email);
  const jiraConnected = useAuthStore((s) => s.jiraConnected);

  const sessionNorm = sessionEmail?.trim().toLowerCase() ?? '';
  const jiraEmailMismatch =
    !!sessionNorm &&
    ((!!jiraEmail && jiraEmail.trim().toLowerCase() !== sessionNorm) ||
      (!!jiraProfileEmail && jiraProfileEmail.trim().toLowerCase() !== sessionNorm));

  useEffect(() => {
    setJiraBaseUrl('');
    setJiraEmail('');
    setProjectKey('');
    setConnection('not_connected');
    setInlineMessage('idle');
    setJiraProfileEmail(null);

    if (!userId) return;

    Promise.all([
      fetch(`/api/settings/jira/${userId}`, apiFetchInit()).then((r) => r.json()),
      fetch('/api/auth/jira/me', apiFetchInit()).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([settings, jiraMe]) => {
        const atlassianEmail =
          (jiraMe?.jiraProfile as { emailAddress?: string } | null)?.emailAddress ?? null;
        if (atlassianEmail) setJiraProfileEmail(atlassianEmail);
        if (settings?.exists) {
          if (settings.jiraBaseUrl) setJiraBaseUrl(settings.jiraBaseUrl);
          if (settings.jiraEmail) setJiraEmail(settings.jiraEmail);
          if (settings.projectKey) setProjectKey(settings.projectKey);
          if (settings.connectionStatus === 'connected' || jiraMe?.jiraConnected) {
            setConnection('connected');
          }
        } else if (jiraMe?.jiraConnected) {
          setConnection('connected');
          if (jiraMe.jiraBaseUrl) setJiraBaseUrl(jiraMe.jiraBaseUrl);
          const email =
            (jiraMe.jiraProfile as { emailAddress?: string } | null)?.emailAddress ||
            settings?.jiraEmail;
          if (email) setJiraEmail(email);
        } else if (sessionEmail) {
          setJiraEmail(sessionEmail);
        }
      })
      .catch(() => {
        if (sessionEmail) setJiraEmail(sessionEmail);
      });
  }, [userId, sessionEmail]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('oauth') !== 'linked') return;
    window.history.replaceState({}, '', window.location.pathname);
    setInlineMessage('success');
    setConnection('connected');
    setJiraSkipped(false);
    useAuthStore.setState({ jiraSkipped: false, jiraConnected: true });
    if (userId) void queryClient.invalidateQueries({ queryKey: projectListKey(userId) });
  }, [userId]);

  const isConnected = connection === 'connected' || jiraConnected;
  const buttonLabel = inlineMessage === 'failed' ? 'Retry' : 'Save project key';

  const saveProjectKey = async () => {
    if (!userId || !projectKey.trim()) return;
    setBusy(true);
    try {
      await fetch(`/api/settings/jira/${userId}`, apiFetchInit({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jiraBaseUrl: jiraBaseUrl.trim() || undefined,
          jiraEmail: jiraEmail.trim() || undefined,
          projectKey: projectKey.trim(),
          connectionStatus: 'connected',
        }),
      }));
      setInlineMessage('success');
    } catch {
      setInlineMessage('failed');
    } finally {
      setBusy(false);
    }
  };

  const logout = useAuthStore((s) => s.logout);

  return (
    <div className="p-8 max-w-4xl mx-auto animate-in fade-in duration-300 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground">Jira Authentication Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Jira access is configured when you sign in on the login page.
        </p>
      </div>

      {jiraEmailMismatch && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-foreground">
          <p className="font-medium text-amber-600 dark:text-amber-400">Jira account mismatch</p>
          <p className="mt-1 text-muted-foreground">
            You are signed in as <strong className="text-foreground">{sessionEmail}</strong>, but stored
            Jira settings reference a different account. Sign out and sign in again from the login page
            with the correct Atlassian account.
          </p>
        </div>
      )}

      <div
        className={cn(
          'rounded-xl border border-[#E8B867]/25 bg-card/90 px-4 py-3 flex items-center gap-2',
          isConnected && 'border-[#E8B867]/45',
        )}
      >
        <span
          className={cn(
            'h-2.5 w-2.5 rounded-full shrink-0',
            isConnected ? 'bg-[#E8B867]' : 'bg-muted-foreground/50',
          )}
          aria-hidden
        />
        <span className="text-sm font-medium text-foreground">
          {isConnected ? 'Connected via Atlassian OAuth' : 'Not connected'}
        </span>
      </div>

      {!isConnected ? (
        <div className="rounded-xl border border-[#E8B867]/20 bg-card/90 p-6 sm:p-8 shadow-lg shadow-black/20 space-y-4">
          <p className="text-sm text-muted-foreground">
            Jira is not connected for this session. Sign out and sign in again from the login page
            with your Atlassian account.
          </p>
          <Button type="button" variant="outline" onClick={() => logout()}>
            Sign out
          </Button>
        </div>
      ) : (
        <div className="rounded-xl border border-[#E8B867]/20 bg-card/90 p-6 sm:p-8 shadow-lg shadow-black/20 space-y-6">
          <p className="text-sm text-muted-foreground">
            Your Atlassian account is linked at sign-in. Optionally set a default Jira project key.
            To use a different account, sign out and sign in again from the login page.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="jira-url-oauth">Jira site</Label>
              <Input id="jira-url-oauth" value={jiraBaseUrl} readOnly className="bg-background/50" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="jira-email-oauth">Account</Label>
              <Input id="jira-email-oauth" value={jiraEmail} readOnly className="bg-background/50" />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="jira-project-oauth">Default project key (optional)</Label>
              <Input
                id="jira-project-oauth"
                value={projectKey}
                onChange={(e) => setProjectKey(e.target.value)}
                placeholder="e.g., AFLOW"
                className="bg-background/50"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            {inlineMessage === 'success' && (
              <span className="text-sm text-[#E8B867] font-medium">Saved</span>
            )}
            {inlineMessage === 'failed' && (
              <span className="text-sm text-destructive font-medium">Save failed</span>
            )}
            <Button
              type="button"
              className="bg-gradient-to-r from-[#E8B867] to-[#C8832A] hover:from-[#D4A854] hover:to-[#B87A28] text-[#0A0A0A] font-semibold shadow-md shadow-[#E8B867]/15"
              onClick={() => void saveProjectKey()}
              disabled={busy || !projectKey.trim()}
            >
              {busy ? '…' : buttonLabel}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
