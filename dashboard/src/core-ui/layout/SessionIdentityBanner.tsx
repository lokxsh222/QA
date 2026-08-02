import React from 'react';
import { useAuthStore } from '@/core-api/redux/authStore';
import { jiraConnectedTextClass } from '@/core-ui/constants/jiraConnectionStyles';
import { cn } from '@/core-ui/utils/utils';

interface SessionIdentityBannerProps {
  endContent?: React.ReactNode;
}

export function SessionIdentityBanner({ endContent }: SessionIdentityBannerProps) {
  const isLoggedIn = useAuthStore((s) => s.isLoggedIn);
  const displayName = useAuthStore((s) => s.displayName);
  const email = useAuthStore((s) => s.email);
  const jiraConnected = useAuthStore((s) => s.jiraConnected);
  const jiraSkipped = useAuthStore((s) => s.jiraSkipped);

  if (!isLoggedIn || !email) return null;

  const name = displayName || email.split('@')[0] || 'User';
  const jiraActive = jiraConnected && !jiraSkipped;

  return (
    <div
      className={cn(
        'mx-6 mt-4 mb-0 rounded-lg border border-border/60 bg-muted/30 px-4 py-2',
        'text-sm text-muted-foreground flex items-center justify-between gap-3 min-h-11',
      )}
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        <span>
          Signed in as:{' '}
          <span className="font-medium text-foreground">
            {name} ({email})
          </span>
        </span>
        <span className="text-border">·</span>
        <span className={jiraConnectedTextClass(jiraActive)}>
          Jira: {jiraActive ? 'connected' : 'not connected'}
        </span>
      </div>
      {endContent ? (
        <div className="flex items-center gap-2 shrink-0">{endContent}</div>
      ) : null}
    </div>
  );
}
