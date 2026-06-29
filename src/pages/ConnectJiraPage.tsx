import { useEffect } from 'react';
import { Zap } from 'lucide-react';
import { useLocation } from 'wouter';
import { cn } from '@/lib/utils';
import { bffAbsoluteUrl } from '@/apiBase';
import { setJiraGateSkipped } from '@/lib/jiraGate';
import { hydrateJiraCloudIdFromUrl } from '@/api/jiraBrowse';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { AuthAmbientBackdrop } from '@/pages/auth/AuthAmbientBackdrop';

const GOLD = '#d9a773';

/**
 * Post-login screen: connect Atlassian / Jira via BFF OAuth (same flow as QA-Agent-Frontend EntryGate).
 */
export default function ConnectJiraPage() {
  const [, navigate] = useLocation();
  const jiraAccessToken = useOrchestrationStore((s) => s.jiraAccessToken);

  useEffect(() => {
    useOrchestrationStore.getState().hydrateJiraTokenFromUrl();
    hydrateJiraCloudIdFromUrl();
    useOrchestrationStore.getState().stripTokenFromUrl();
  }, []);

  useEffect(() => {
    if (jiraAccessToken) {
      navigate('/', { replace: true });
    }
  }, [jiraAccessToken, navigate]);

  const startJiraOAuth = () => {
    window.location.assign(bffAbsoluteUrl('/api/qa/jira/login'));
  };

  const skipForNow = () => {
    setJiraGateSkipped();
    navigate('/', { replace: true });
  };

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden bg-[#0b0b0d] text-[#fafafa] flex items-center justify-center px-5 py-10">
      <AuthAmbientBackdrop />

      <div
        className={cn(
          'relative z-10 w-full max-w-[440px] rounded-2xl border border-[#3f3f46]/90 bg-[#18181b]/95 p-8 shadow-[0_0_0_1px_rgba(0,0,0,0.4),0_24px_48px_-12px_rgba(0,0,0,0.65)]',
          'backdrop-blur-sm'
        )}
      >
        <div className="mb-8 flex items-start gap-3">
          <div
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#d9a773]/20 text-[#d9a773] ring-1 ring-[#d9a773]/35"
            aria-hidden
          >
            <Zap className="h-6 w-6" strokeWidth={2.2} />
          </div>
          <div className="min-w-0 flex flex-col gap-0.5 pt-0.5">
            <span className="text-lg font-bold tracking-tight text-[#fafafa]">QA Agent</span>
            <p className="text-xs leading-snug text-[#a1a1aa]">AI-assisted test design &amp; execution</p>
          </div>
        </div>

        <h1 className="text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl">Connect to Jira</h1>
        <p className="mt-3 text-sm leading-relaxed text-[#d4d4d8]">
          Sign in with your Atlassian account (same consent screen as{' '}
          <strong className="font-semibold text-[#fafafa]">QA Dashboard</strong> on your Jira site).
        </p>

        <button
          type="button"
          onClick={startJiraOAuth}
          className={cn(
            'mt-8 flex h-12 w-full items-center justify-center rounded-lg text-sm font-bold transition',
            'bg-[#d9a773] text-[#1a1a1a] hover:bg-[#edc895] hover:shadow-[0_0_28px_-6px_rgba(217,167,115,0.55)] active:scale-[0.99]'
          )}
        >
          Continue with Atlassian / Jira
        </button>

        <button
          type="button"
          onClick={skipForNow}
          className="mt-4 w-full text-center text-sm font-medium text-[#a1a1aa] underline-offset-4 transition hover:text-[#d4d4d8] hover:underline"
        >
          Skip for now
        </button>

        <p className="mt-8 text-center text-[11px] leading-relaxed text-[#71717a]">
          Uses your configured OAuth app. The browser may leave this host briefly, then return here.
        </p>
      </div>

      <div
        className="pointer-events-none absolute bottom-0 left-0 right-0 h-px opacity-60 animate-qa-auth-shimmer"
        style={{
          backgroundImage: `linear-gradient(90deg, transparent, ${GOLD}, transparent)`,
        }}
      />
    </div>
  );
}
