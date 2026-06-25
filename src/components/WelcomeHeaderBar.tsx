import { useMemo } from 'react';
import { Bell, LogOut, Plus, Settings } from 'lucide-react';
import { useLocation } from 'wouter';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuthStore } from '@/store/authStore';
import { useUserStore } from '@/store/userStore';
import { cn } from '@/lib/utils';

const MOCK_NOTIFICATIONS = [
  {
    id: 'n1',
    title: 'Execution batch finished',
    body: 'Customer Onboarding — 30 tests run, 5 failed.',
    time: '12 min ago',
  },
  {
    id: 'n2',
    title: 'Bugs ready for retest',
    body: '3 defects moved to Ready for Retest in Jira.',
    time: '1 hr ago',
  },
  {
    id: 'n3',
    title: 'Report published',
    body: 'QA summary synced to project wiki.',
    time: 'Yesterday',
  },
] as const;

function avatarInitials(first: string, last: string, displayName: string): string {
  const a = (first || '').trim().charAt(0);
  const b = (last || '').trim().charAt(0);
  if (a && b) return (a + b).toUpperCase();
  if (a) return a.toUpperCase();
  const d = (displayName || 'U').trim();
  if (d.length >= 2) {
    const parts = d.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
    return d.slice(0, 2).toUpperCase();
  }
  return (d.charAt(0) || 'U').toUpperCase();
}

export interface WelcomeHeaderBarProps {
  /** Quick-create — wired from sidebar / dashboard (+ icon). */
  onQuickNew?: () => void;
  rootClassName?: string;
  /** When true, header actions that navigate or start a new project are disabled. */
  interactionLocked?: boolean;
}

/**
 * Shared top welcome strip: notifications, new shortcut, theme, avatar.
 */
export function WelcomeHeaderBar({ onQuickNew, rootClassName, interactionLocked }: WelcomeHeaderBarProps) {
  const [, navigate] = useLocation();
  const logout = useAuthStore((s) => s.logout);
  const displayName = useUserStore((s) => s.displayName);
  const firstName = useUserStore((s) => s.firstName);
  const lastName = useUserStore((s) => s.lastName);
  const profileImage = useUserStore((s) => s.profileImageSrc);

  const initials = useMemo(
    () => avatarInitials(firstName, lastName, displayName),
    [firstName, lastName, displayName]
  );

  const lockTitle = 'Finish the current operation before leaving this page.';

  const iconBtn =
    'h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground p-0 [&_svg]:h-5 [&_svg]:w-5';

  return (
    <div
      className={cn(
        'h-[4.5rem] min-h-[4.5rem] shrink-0 box-border border-b border-border bg-background/95',
        'px-4 sm:px-6 lg:px-8 flex flex-row flex-nowrap items-center justify-between gap-x-4 gap-y-0 overflow-hidden',
        rootClassName
      )}
    >
      <h1 className="text-lg sm:text-xl font-semibold text-foreground min-w-0 truncate pr-2">
        Welcome,{' '}
        <span className="text-[#d4a574] dark:text-[#e8c088]">{displayName || 'User'}</span>
      </h1>

      <div className="flex shrink-0 flex-row flex-nowrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={iconBtn}
              aria-label="Notifications"
              disabled={interactionLocked}
              title={interactionLocked ? lockTitle : undefined}
            >
              <Bell strokeWidth={2} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[min(100vw-2rem,22rem)] p-0">
            <div className="border-b border-border px-3 py-2 text-sm font-semibold text-foreground">
              Notifications
            </div>
            <ul className="max-h-[min(320px,50vh)] overflow-y-auto py-1">
              {MOCK_NOTIFICATIONS.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className="flex w-full flex-col gap-0.5 px-3 py-2.5 text-left text-sm hover:bg-muted/80 transition-colors"
                    onClick={() => {}}
                  >
                    <span className="font-medium text-foreground">{n.title}</span>
                    <span className="text-xs text-muted-foreground leading-snug">{n.body}</span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">{n.time}</span>
                  </button>
                </li>
              ))}
            </ul>
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={iconBtn}
          aria-label="New project"
          disabled={interactionLocked || !onQuickNew}
          title={interactionLocked ? lockTitle : undefined}
          onClick={() => onQuickNew?.()}
        >
          <Plus strokeWidth={2} />
        </Button>

        <ThemeToggle disabled={interactionLocked} />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(
                'h-9 w-9 shrink-0 rounded-full border-2 border-border p-0',
                'bg-muted text-xs font-bold text-foreground hover:bg-muted/90 hover:text-foreground'
              )}
              aria-label="Account menu"
              disabled={interactionLocked}
              title={interactionLocked ? lockTitle : undefined}
            >
              {profileImage ? (
                <img
                  src={profileImage}
                  alt=""
                  className="h-full w-full rounded-full object-cover"
                  referrerPolicy="no-referrer"
                  onError={() => useUserStore.getState().setProfileImageSrc(null)}
                />
              ) : (
                <span className="leading-none">{initials}</span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="font-normal">
              <div className="flex flex-col gap-0.5">
                <p className="text-sm font-medium text-foreground">{displayName || 'User'}</p>
                <p className="text-xs text-muted-foreground">Account</p>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="cursor-pointer" onClick={() => navigate('/settings')}>
              <Settings className="mr-2 h-4 w-4" aria-hidden />
              Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
              onClick={() => {
                logout();
                navigate('/');
              }}
            >
              <LogOut className="mr-2 h-4 w-4" aria-hidden />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
