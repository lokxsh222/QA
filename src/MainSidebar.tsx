import { useState, useEffect, useMemo } from 'react';
import {
  type LucideIcon,
  LayoutDashboard,
  FolderKanban,
  Play,
  Settings,
  ChevronRight,
  ChevronLeft,
  LogOut,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { cn } from '@/lib/utils';
import { AppBrandWordmark } from '@/components/AppBrandWordmark';
import { APP_DISPLAY_NAME } from '@/lib/appDisplayName';
import { useUserStore } from '@/store/userStore';

const LOGO_DARK_THEME = `${import.meta.env.BASE_URL}phtn-logo-dark-theme.svg`;
const LOGO_LIGHT_THEME = `${import.meta.env.BASE_URL}phtn-logo-light-theme.svg`;

export type NavRoute =
  | 'dashboard'
  | 'projects'
  | 'execute-workflow'
  | 'settings';

interface MainSidebarProps {
  currentRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  onLogout?: () => void;
  /** When true, route changes and logout are blocked (e.g. workflow orchestration in progress). */
  navLocked?: boolean;
}

const NAV_ITEMS: { id: NavRoute; label: string; icon: LucideIcon }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'execute-workflow', label: 'Execute Workflow', icon: Play },
  { id: 'settings', label: 'Settings', icon: Settings },
];

/** Selected nav row: tan bar + charcoal label/icons (#1e1e1e) in light and dark */
const navActive = 'bg-[#d4a574] text-[#1e1e1e] dark:bg-[#d4a574] dark:text-[#1e1e1e]';
const navActiveIndicator = 'bg-[#1e1e1e]';

/** Light theme: dark labels #0a0a0a */
const navTextLight = 'text-[#0a0a0a] dark:text-muted-foreground';

function avatarInitials(first: string, last: string, displayName: string): string {
  const a = (first || '').trim().charAt(0);
  const b = (last || '').trim().charAt(0);
  if (a && b) return (a + b).toUpperCase();
  if (a) return a.toUpperCase();
  const d = (displayName || 'U').trim();
  if (d.length >= 2) return d.slice(0, 2).toUpperCase();
  return (d.charAt(0) || 'U').toUpperCase();
}

export function MainSidebar({ currentRoute, onNavigate, onLogout, navLocked }: MainSidebarProps) {
  const { resolvedTheme } = useTheme();
  const [logoMounted, setLogoMounted] = useState(false);
  useEffect(() => {
    setLogoMounted(true);
  }, []);
  const sidebarLogoSrc =
    logoMounted && resolvedTheme === 'light' ? LOGO_LIGHT_THEME : LOGO_DARK_THEME;

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('nav:sidebarCollapsed') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('nav:sidebarCollapsed', String(collapsed));
    } catch {}
  }, [collapsed]);

  const profileImage = useUserStore((s) => s.profileImageSrc);
  const firstName = useUserStore((s) => s.firstName);
  const lastName = useUserStore((s) => s.lastName);
  const displayName = useUserStore((s) => s.displayName);
  const initials = useMemo(
    () => avatarInitials(firstName, lastName, displayName),
    [firstName, lastName, displayName]
  );

  const lockTitle = 'Finish the current operation before navigating.';

  return (
    <div
      className={cn(
        'h-full flex flex-col bg-background border-r border-border overflow-hidden transition-[width,min-width] duration-200 ease-out',
        collapsed ? 'w-[72px] min-w-[72px]' : 'w-[292px] min-w-[292px]'
      )}
    >
      {collapsed ? (
        <div className="border-b border-border flex h-[4.5rem] shrink-0 box-border flex-col items-center justify-center gap-1 px-2 py-0">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="shrink-0 rounded-md border border-border bg-background p-1.5 text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Expand sidebar"
          >
            <ChevronRight size={18} />
          </button>
          <div className="h-8 w-8 shrink-0 rounded-md flex items-center justify-center overflow-hidden">
            <img src={sidebarLogoSrc} alt={APP_DISPLAY_NAME} className="h-full w-full object-contain" />
          </div>
        </div>
      ) : (
        <div className="flex h-[4.5rem] min-h-[4.5rem] shrink-0 box-border items-center gap-2.5 border-b border-border px-4">
          <div className="h-9 w-9 shrink-0 rounded-md flex items-center justify-center overflow-hidden">
            <img src={sidebarLogoSrc} alt="" className="h-full w-full object-contain" aria-hidden />
          </div>
          <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
            <AppBrandWordmark className="text-[15px] leading-tight" />
          </span>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            className="shrink-0 rounded-md border border-border bg-background p-1.5 text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Collapse sidebar"
          >
            <ChevronLeft size={18} />
          </button>
        </div>
      )}
      <nav className="flex-1 pt-2 flex flex-col" role="navigation" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const active = currentRoute === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              title={collapsed ? item.label : navLocked ? lockTitle : undefined}
              disabled={navLocked}
              onClick={() => !navLocked && onNavigate(item.id)}
              className={cn(
                'flex items-center gap-3 py-3 w-full text-left text-sm font-medium transition-colors relative',
                collapsed ? 'justify-center px-2' : 'px-5',
                navLocked && 'opacity-50 cursor-not-allowed',
                active
                  ? cn('font-semibold', navActive)
                  : cn(
                      'text-muted-foreground hover:bg-muted/50 hover:text-foreground dark:hover:bg-white/5',
                      navTextLight,
                      'hover:text-[#0a0a0a] dark:hover:text-foreground',
                      navLocked && 'hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent dark:hover:text-muted-foreground'
                    )
              )}
              aria-current={active ? 'page' : undefined}
            >
              {active && (
                <span
                  className={cn(
                    'absolute left-0 top-0 bottom-0 w-1 rounded-r',
                    navActiveIndicator
                  )}
                />
              )}
              <Icon size={18} />
              {!collapsed && item.label}
            </button>
          );
        })}
      </nav>
      <div
        className={cn(
          'border-t border-border py-3 flex min-w-0',
          collapsed ? 'flex-col items-center gap-2 px-2' : 'flex-row items-center gap-2 px-3'
        )}
      >
        <button
          type="button"
          disabled={navLocked}
          title={navLocked ? lockTitle : undefined}
          onClick={() => !navLocked && onNavigate('settings')}
          className={cn(
            'shrink-0 h-10 w-10 rounded-full border-2 border-border overflow-hidden',
            'bg-muted flex items-center justify-center text-xs font-semibold text-foreground',
            'hover:ring-2 hover:ring-[#E8B867]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8B867]/50 transition-shadow',
            navLocked && 'opacity-50 cursor-not-allowed hover:ring-0'
          )}
          aria-label="Open settings"
        >
          {profileImage ? (
            <img
              src={profileImage}
              alt=""
              className="h-full w-full object-cover"
              referrerPolicy="no-referrer"
              onError={() => useUserStore.getState().setProfileImageSrc(null)}
            />
          ) : (
            initials
          )}
        </button>
        {collapsed ? (
          <button
            type="button"
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive transition-colors',
              navTextLight,
              navLocked && 'opacity-50 cursor-not-allowed hover:bg-transparent hover:text-muted-foreground'
            )}
            disabled={navLocked}
            title={navLocked ? lockTitle : undefined}
            onClick={() => !navLocked && onLogout?.()}
            aria-label="Log out"
          >
            <LogOut size={18} />
          </button>
        ) : (
          <button
            type="button"
            className={cn(
              'flex flex-1 min-w-0 items-center gap-3 py-2 text-left text-sm font-medium text-muted-foreground hover:text-destructive transition-colors rounded-md px-2 -mx-2',
              navTextLight,
              navLocked && 'opacity-50 cursor-not-allowed hover:text-muted-foreground'
            )}
            disabled={navLocked}
            title={navLocked ? lockTitle : undefined}
            onClick={() => !navLocked && onLogout?.()}
          >
            <LogOut size={18} className="shrink-0" />
            <span className="truncate">Logout</span>
          </button>
        )}
      </div>
    </div>
  );
}
