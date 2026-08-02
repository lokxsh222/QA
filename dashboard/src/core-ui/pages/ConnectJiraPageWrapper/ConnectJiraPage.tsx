import React, { useState } from 'react';
import { Zap } from 'lucide-react';
import { useAuthStore } from '@/core-api/redux/authStore';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { withAppBase } from '@/core-ui/utils/appBase';
import { setJiraSkipped } from '@/core-ui/utils/jiraConnectGate';
import { APP_DISPLAY_NAME } from '@/core-ui/constants/appDisplayName';

interface ConnectJiraPageProps {
  onPassGate: () => void;
}

/**
 * QA Agent–style centered Connect to Jira screen (post-login step).
 * Continue always opens the Atlassian OAuth consent page.
 */
export function ConnectJiraPage({ onPassGate }: ConnectJiraPageProps) {
  const [busy, setBusy] = useState(false);

  const handleContinue = () => {
    setJiraSkipped(false);
    useAuthStore.setState({ jiraSkipped: false });
    setBusy(true);
    window.location.assign(
      withAppBase('/api/auth/jira/connect?returnTo=/&consent=1'),
    );
  };

  const handleSkip = () => {
    setJiraSkipped(true);
    useAuthStore.setState({ jiraSkipped: true });
    onPassGate();
  };

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#0a0a0a] text-foreground">
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.14]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.06) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      <div className="relative z-10 flex min-h-screen items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#121212] p-8 shadow-2xl">
          <div className="mb-8 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#C9A55C]/20 border border-[#C9A55C]/30">
              <Zap className="h-5 w-5 text-[#C9A55C]" />
            </div>
            <div>
              <p className="text-lg font-semibold text-white leading-tight">{APP_DISPLAY_NAME}</p>
              <p className="text-sm text-white/50">AI-assisted requirements &amp; story generation</p>
            </div>
          </div>

          <h1 className="text-2xl font-bold text-white mb-3">Connect to Jira</h1>
          <p className="text-sm text-white/55 mb-8 leading-relaxed">
            Sign in with your Atlassian account (same consent screen as your Jira site).
          </p>

          {busy && (
            <p className="text-xs text-white/45 text-center mb-4">Redirecting to Atlassian…</p>
          )}

          <Button
            type="button"
            disabled={busy}
            onClick={handleContinue}
            className="w-full h-11 rounded-lg bg-[#C9A55C] hover:bg-[#B8944F] text-[#0a0a0a] font-semibold text-sm border-0 shadow-none"
          >
            Continue with Atlassian / Jira
          </Button>

          <button
            type="button"
            disabled={busy}
            onClick={handleSkip}
            className="mt-5 w-full text-sm text-white/45 hover:text-white/70 transition-colors text-center"
          >
            Skip for now
          </button>

          <p className="mt-8 text-[11px] text-white/30 text-center leading-relaxed">
            Uses your configured OAuth app. The browser may leave this host briefly, then return here.
          </p>
        </div>
      </div>

      <p className="pointer-events-none absolute bottom-5 left-5 text-[10px] tracking-wide text-white/25 uppercase">
        PHTN.AI SDLC PIPELINE INTELLIGENCE
      </p>
    </div>
  );
}
