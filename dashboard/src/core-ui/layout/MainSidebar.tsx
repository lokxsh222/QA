import React, { useState, useEffect, useMemo } from 'react';
import { LayoutDashboard, FolderKanban, Play, Settings, User, ShieldCheck, ChevronDown, ChevronRight, ChevronLeft, LogOut, ClipboardCheck, RefreshCw } from 'lucide-react';
import { useTheme } from 'next-themes';
import { cn } from '@/core-ui/utils/utils';
import { APP_DISPLAY_NAME } from '@/core-ui/constants/appDisplayName';
import { useAuthStore } from '@/core-api/redux/authStore';
import { useUserStore } from '@/core-api/redux/userStore';
import logoDarkUrl from '@/core-ui/assets/svg/phtn-logo-dark-theme.svg?url';
import logoLightUrl from '@/core-ui/assets/svg/phtn-logo-light-theme.svg?url';

const LOGO_DARK_THEME = logoDarkUrl;
const LOGO_LIGHT_THEME = logoLightUrl;

export type NavRoute = 'dashboard' | 'projects' | 'execute-workflow' | 'us-quality-assessment' | 'scope-creep-workflow' | 'user-settings' | 'auth-settings';

interface MainSidebarProps {
  currentRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  onLogout?: () => void;
}

const NAV_ITEMS: { id: NavRoute; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'execute-workflow', label: 'Execute Workflow', icon: Play },
  { id: 'us-quality-assessment', label: 'US Quality Assessment', icon: ClipboardCheck },
  { id: 'scope-creep-workflow', label: 'Scope Creep', icon: RefreshCw },
];

const SETTINGS_CHILDREN: { id: NavRoute; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'user-settings', label: 'User Settings', icon: User },
  { id: 'auth-settings', label: 'Authentication Settings', icon: ShieldCheck },
];

/** Dark mode: selected nav row */
const navActiveDark = 'dark:bg-[#d4a574] dark:text-[#1e1e1e]';
const navActiveIndicatorDark = 'dark:bg-[#1e1e1e]';

/** Light mode: default nav label #0a0a0a; selected row white text on #d4a574 */
const navTextLight = 'light:text-[#0a0a0a]';
const navActiveLight = 'light:bg-[#d4a574] light:text-[#ffffff]';
const navActiveIndicatorLight = 'light:bg-white';

function avatarInitials(first: string, last: string, displayName: string): string {
  const a = (first || '').trim().charAt(0);
  const b = (last || '').trim().charAt(0);
  if (a && b) return (a + b).toUpperCase();
  if (a) return a.toUpperCase();
  const d = (displayName || 'U').trim();
  if (d.length >= 2) return d.slice(0, 2).toUpperCase();
  return (d.charAt(0) || 'U').toUpperCase();
}

export function MainSidebar({ currentRoute, onNavigate, onLogout }: MainSidebarProps) {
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

  const [settingsOpen, setSettingsOpen] = useState(() => {
    try { return localStorage.getItem('nav:settingsOpen') === 'true'; } catch { return false; }
  });

  useEffect(() => {
    try {
      localStorage.setItem('nav:sidebarCollapsed', String(collapsed));
    } catch {}
  }, [collapsed]);

  useEffect(() => {
    try { localStorage.setItem('nav:settingsOpen', String(settingsOpen)); } catch {}
  }, [settingsOpen]);

  const isSettingsChild = currentRoute === 'user-settings' || currentRoute === 'auth-settings';

  const sessionDisplayName = useAuthStore((s) => s.displayName);
  const sessionEmail = useAuthStore((s) => s.email);
  const signedInLabel = sessionEmail || sessionDisplayName;
  const profileImage = useUserStore((s) => s.profileImageDataUrl);
  const firstName = useUserStore((s) => s.firstName);
  const lastName = useUserStore((s) => s.lastName);
  const displayName = sessionDisplayName || sessionEmail?.split('@')[0] || 'User';
  const initials = useMemo(
    () => avatarInitials(firstName, lastName, displayName),
    [firstName, lastName, displayName]
  );

  return (
    <div
      className={cn(
        'h-full flex flex-col bg-background border-r border-border overflow-hidden transition-[width,min-width] duration-200 ease-out',
        collapsed ? 'w-[72px] min-w-[72px]' : 'w-[240px] min-w-[240px]'
      )}
    >
      {collapsed ? (
        <div className="border-b border-border flex min-h-[4.5rem] flex-col items-center justify-center gap-2 px-2 py-2">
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
        <div className="h-[4.5rem] px-3 border-b border-border flex items-center gap-2 shrink-0 box-border">
          <div className="h-9 w-9 shrink-0 rounded-md flex items-center justify-center overflow-hidden">
            <img src={sidebarLogoSrc} alt="" className="h-full w-full object-contain" aria-hidden />
          </div>
          <span className="font-bold text-[15px] text-foreground tracking-tight leading-tight min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
            {APP_DISPLAY_NAME}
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
              title={collapsed ? item.label : undefined}
              onClick={() => onNavigate(item.id)}
              className={cn(
                'flex items-center gap-3 py-3 w-full text-left text-sm font-medium transition-colors relative',
                collapsed ? 'justify-center px-2' : 'px-4',
                active
                  ? cn('bg-muted text-foreground font-semibold', navActiveDark, navActiveLight)
                  : cn(
                      'text-muted-foreground hover:bg-muted/50 hover:text-foreground dark:hover:bg-white/5',
                      navTextLight,
                      'light:hover:text-[#0a0a0a]'
                    )
              )}
              aria-current={active ? 'page' : undefined}
            >
              {active && (
                <span
                  className={cn(
                    'absolute left-0 top-0 bottom-0 w-1 bg-primary rounded-r',
                    navActiveIndicatorDark,
                    navActiveIndicatorLight
                  )}
                />
              )}
              <Icon size={18} />
              {!collapsed && item.label}
            </button>
          );
        })}
        <button
          type="button"
          title={collapsed ? 'Settings' : undefined}
          onClick={() => {
            if (collapsed) {
              setCollapsed(false);
              setSettingsOpen(true);
            } else {
              setSettingsOpen(!settingsOpen);
            }
          }}
          className={cn(
            'flex items-center gap-3 py-3 w-full text-left text-sm font-medium transition-colors relative',
            collapsed ? 'justify-center px-2' : 'px-4',
            /* Parent row is never gold — only the active sub-item (User / Auth settings) gets navActiveDark */
            settingsOpen || isSettingsChild
              ? cn('text-foreground hover:bg-muted/50 dark:hover:bg-white/5', navTextLight)
              : cn(
                  'text-muted-foreground hover:bg-muted/50 hover:text-foreground dark:hover:bg-white/5',
                  navTextLight,
                  'light:hover:text-[#0a0a0a]'
                )
          )}
          aria-expanded={!collapsed && settingsOpen}
        >
          <Settings size={18} />
          {!collapsed && (
            <>
              <span className="flex-1">Settings</span>
              {settingsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </>
          )}
        </button>
        {!collapsed && settingsOpen && (
          <div className="flex flex-col">
            {SETTINGS_CHILDREN.map((item) => {
              const active = currentRoute === item.id;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={cn(
                    'flex items-center gap-3 pl-12 pr-4 py-2.5 w-full text-left text-sm font-medium transition-colors relative',
                    active
                      ? cn('bg-muted text-foreground font-semibold', navActiveDark, navActiveLight)
                      : cn(
                          'text-muted-foreground hover:bg-muted/50 hover:text-foreground dark:hover:bg-white/5',
                          navTextLight,
                          'light:hover:text-[#0a0a0a]'
                        )
                  )}
                  aria-current={active ? 'page' : undefined}
                >
                  {active && (
                    <span
                      className={cn(
                        'absolute left-0 top-0 bottom-0 w-1 bg-primary rounded-r',
                        navActiveIndicatorDark,
                        navActiveIndicatorLight
                      )}
                    />
                  )}
                  <Icon size={16} />
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </nav>
      <div
        className={cn(
          'border-t border-border py-3 flex min-w-0',
          collapsed ? 'flex-col items-center gap-2 px-2' : 'flex-row items-center gap-2 px-3'
        )}
      >
        <button
          type="button"
          onClick={() => onNavigate('user-settings')}
          className={cn(
            'shrink-0 h-10 w-10 rounded-full border-2 border-border overflow-hidden',
            'bg-muted flex items-center justify-center text-xs font-semibold text-foreground',
            'hover:ring-2 hover:ring-[#E8B867]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8B867]/50 transition-shadow'
          )}
          aria-label="Open user settings"
        >
          {profileImage ? (
            <img src={profileImage} alt="" className="h-full w-full object-cover" />
          ) : (
            initials
          )}
        </button>
        {collapsed ? (
          <button
            type="button"
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive transition-colors',
              navTextLight
            )}
            onClick={() => onLogout?.()}
            aria-label="Log out"
          >
            <LogOut size={18} />
          </button>
        ) : (
          <div className="flex flex-1 min-w-0 flex-col gap-1">
            {signedInLabel ? (
              <p className="px-2 text-[11px] text-muted-foreground truncate" title={signedInLabel}>
                Signed in as <span className="text-foreground font-medium">{signedInLabel}</span>
              </p>
            ) : null}
            <button
              type="button"
              className={cn(
                'flex w-full min-w-0 items-center gap-3 py-2 text-left text-sm font-medium text-muted-foreground hover:text-destructive transition-colors rounded-md px-2 -mx-2',
                navTextLight
              )}
              onClick={() => onLogout?.()}
            >
              <LogOut size={18} className="shrink-0" />
              <span className="truncate">Logout</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
