import { useCallback, useEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import { useLocation } from 'wouter';
import { cn } from '@/lib/utils';
import { bffAbsoluteUrl } from '@/apiBase';
import { setJiraGateSkipped } from '@/lib/jiraGate';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { AuthAmbientBackdrop } from '@/pages/auth/AuthAmbientBackdrop';

const GOLD = '#d9a773';

/** Get the expected origin for postMessage validation (same origin as BFF callback) */
function getExpectedOrigin(): string {
  // In production, this should match the app's deployed origin
  return window.location.origin;
}

/**
 * Request storage access for Safari/Firefox which block third-party cookies.
 * Must be called from a user gesture (click handler).
 */
async function requestStorageAccessIfNeeded(): Promise<void> {
  // Check if we're in a cross-origin iframe
  const isIframe = window.self !== window.top;
  if (!isIframe) return;

  // Check if Storage Access API is available
  if (typeof document.requestStorageAccess !== 'function') return;

  try {
    // Check if we already have access
    const hasAccess = await document.hasStorageAccess?.();
    if (hasAccess) return;

    // Request access - this may prompt the user in Safari
    await document.requestStorageAccess();
    console.log('Storage access granted');
  } catch (err) {
    // User denied or API not available - continue anyway, httpOnly cookies via BFF may still work
    console.warn('Storage access request failed:', err);
  }
}

/**
 * Post-login screen: connect Atlassian / Jira via BFF OAuth.
 * Uses popup-based OAuth to avoid X-Frame-Options/CSP issues when embedded in an iframe.
 * 
 * Security notes:
 * - postMessage origins are validated both ways
 * - Prefer httpOnly session cookie over token in JS (BFF should set it)
 * - Storage Access API requested for Safari/Firefox third-party cookie blocking
 */
export default function ConnectJiraPage() {
  const [, navigate] = useLocation();
  const jiraAccessToken = useOrchestrationStore((s) => s.jiraAccessToken);
  const popupRef = useRef<Window | null>(null);
  const [storageAccessRequested, setStorageAccessRequested] = useState(false);

  useEffect(() => {
    useOrchestrationStore.getState().hydrateJiraTokenFromUrl();
    useOrchestrationStore.getState().stripTokenFromUrl();
  }, []);

  /**
   * If this page is loaded in a popup (OAuth callback redirect), handle the callback:
   * - Post success signal back to the opener (no token - BFF sets httpOnly cookie)
   * - Close the popup
   */
  useEffect(() => {
    const isPopup = window.opener && window.opener !== window;
    if (!isPopup) return;

    // Signal success to opener - don't send token, BFF should use httpOnly session cookie
    // The opener will refresh session state from BFF
    try {
      window.opener.postMessage(
        { type: 'jira-auth-success' },
        getExpectedOrigin() // Explicit origin, never use '*'
      );
    } catch (err) {
      console.error('Failed to postMessage to opener:', err);
    }
    
    // Close popup after a brief delay
    setTimeout(() => window.close(), 500);
  }, []);

  useEffect(() => {
    // Don't navigate if we're in a popup - let the popup close instead
    const isPopup = window.opener && window.opener !== window;
    if (jiraAccessToken && !isPopup) {
      navigate('/', { replace: true });
    }
  }, [jiraAccessToken, navigate]);

  /**
   * Handle messages from the OAuth popup window.
   * The popup posts back the auth result after Atlassian OAuth completes.
   */
  const handleOAuthMessage = useCallback(
    (event: MessageEvent) => {
      // SECURITY: Validate origin strictly
      const expectedOrigin = getExpectedOrigin();
      if (event.origin !== expectedOrigin) {
        console.warn('Rejected postMessage from unexpected origin:', event.origin);
        return;
      }

      const { type } = event.data || {};

      if (type === 'jira-auth-success') {
        // BFF should have set httpOnly session cookie - refresh state from server
        // Hydrate from URL/storage in case BFF also passed token for backward compat
        useOrchestrationStore.getState().hydrateJiraTokenFromUrl();
        popupRef.current = null;
        
        // Force a re-check of auth state from BFF
        // The RootLayout will handle navigation once jiraAccessToken is set
      } else if (type === 'jira-auth-error') {
        console.error('Jira OAuth error:', event.data?.error);
        popupRef.current = null;
      }
    },
    []
  );

  useEffect(() => {
    window.addEventListener('message', handleOAuthMessage);
    return () => {
      window.removeEventListener('message', handleOAuthMessage);
    };
  }, [handleOAuthMessage]);

  /**
   * Launch OAuth in a popup window instead of redirecting the iframe.
   * This avoids X-Frame-Options / CSP frame-ancestors blocking by Atlassian.
   * IMPORTANT: window.open must be called synchronously in click handler (no await before it)
   */
  const startJiraOAuth = () => {
    // Close any existing popup
    if (popupRef.current && !popupRef.current.closed) {
      popupRef.current.focus();
      return;
    }

    const authorizeUrl = bffAbsoluteUrl('/api/qa/jira/login');

    // Calculate centered popup position
    const width = 600;
    const height = 760;
    const left = window.screenX + (window.outerWidth - width) / 2;
    const top = window.screenY + (window.outerHeight - height) / 2;

    // IMPORTANT: window.open must be synchronous from user click - popup blockers check this
    const popup = window.open(
      authorizeUrl,
      'jira-oauth',
      `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=yes,status=yes,resizable=yes,scrollbars=yes`
    );

    if (popup) {
      popupRef.current = popup;
      popup.focus();
      
      // Request storage access AFTER popup opens (in background, for when popup returns)
      // This doesn't block the popup from opening
      if (!storageAccessRequested) {
        requestStorageAccessIfNeeded().then(() => setStorageAccessRequested(true));
      }
    } else {
      // Popup was blocked - fall back to same-window redirect (won't work in iframe but better than nothing)
      console.warn('Popup blocked. Falling back to redirect (may fail in iframe).');
      window.location.assign(authorizeUrl);
    }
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
