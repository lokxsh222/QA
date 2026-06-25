import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { Link, useLocation } from 'wouter';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/store/authStore';
import { useUserStore } from '@/store/userStore';
import { AuthAmbientBackdrop } from '@/pages/auth/AuthAmbientBackdrop';
import { AuthBrandLockup } from '@/pages/auth/AuthBrandLockup';
import { AuthFlowDiagram } from '@/pages/auth/AuthFlowDiagram';

const REMEMBER_KEY = 'qa-agent-remember-email';
const GOLD = '#d9a773';
const INPUT_CLASS =
  'w-full rounded-lg border border-[#3f3f46] bg-[#18181b] px-3 py-2.5 text-sm text-[#fafafa] placeholder:text-[#71717a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a773]/45 transition-shadow';

const STEPS = [
  { n: '01', title: 'Analyze requirements', desc: 'Readiness scoring & testable scope from PRDs & stories.' },
  { n: '02', title: 'Generate test assets', desc: 'Gherkin cases, coverage, and runnable scenarios.' },
  { n: '03', title: 'Execute & automate', desc: 'Playwright runs with traces, video, and evidence.' },
  { n: '04', title: 'Report & sync to Jira', desc: 'Defects, status, and retest loops in one workflow.' },
] as const;

export default function LoginPage() {
  const [, navigate] = useLocation();
  const login = useAuthStore((s) => s.login);
  const applyLoginEmail = useUserStore((s) => s.applyLoginEmail);

  /** Cycles with center flow: requirements → QA AI hub → tests / automation / defects */
  const [flowPhase, setFlowPhase] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      setFlowPhase((p) => (p + 1) % STEPS.length);
    }, 3400);
    return () => window.clearInterval(id);
  }, []);

  const [email, setEmail] = useState(() => {
    try {
      return localStorage.getItem(REMEMBER_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(() => {
    try {
      return Boolean(localStorage.getItem(REMEMBER_KEY));
    } catch {
      return false;
    }
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [signupHint, setSignupHint] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    const res = await login(email, password);
    setLoading(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not sign you in.');
      return;
    }
    applyLoginEmail(email);
    try {
      if (remember) localStorage.setItem(REMEMBER_KEY, email.trim());
      else localStorage.removeItem(REMEMBER_KEY);
    } catch {
      /* ignore */
    }
    navigate('/connect-jira');
  }

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#0b0b0d] text-[#fafafa]">
      <AuthAmbientBackdrop />

      <div className="relative z-10 flex min-h-[100dvh] w-full flex-col gap-10 px-5 pb-6 pt-5 sm:px-6 sm:pb-8 sm:pt-6 lg:flex-row lg:items-center lg:justify-between lg:gap-5 xl:gap-8 lg:px-8 xl:px-10 2xl:px-14 lg:py-6 xl:py-8">
        {/* Left — narrative */}
        <section className="flex min-w-0 flex-1 flex-col lg:basis-0 xl:pr-6">
          <AuthBrandLockup subtitle="A Photon Group Company" />

          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.28em] text-[#d9a773]">
            AI-native QA platform
          </p>
          <h1 className="mb-3 text-3xl font-bold tracking-tight text-[#fafafa] sm:text-4xl lg:text-[2.35rem] lg:leading-[1.15]">
            QA Agent
          </h1>
          <p className="mb-9 max-w-xl text-sm leading-relaxed text-[#d4d4d8] xl:max-w-2xl">
            From raw requirements to AI-ready tests, automation, and traceable defects in minutes.
          </p>

          <ol className="flex flex-col">
            {STEPS.map((step, idx) => {
              const stepHot = flowPhase === idx;
              const isLast = idx === STEPS.length - 1;
              return (
                <li key={step.n} className="flex items-stretch gap-4">
                  <div className="flex flex-col items-center">
                    <div
                      className={cn(
                        'relative z-[1] flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-[#27272a] text-[11px] font-bold transition-all duration-500',
                        stepHot
                          ? 'scale-110 border-[#d9a773]/70 text-[#d9a773] shadow-[0_0_22px_-6px_rgba(217,167,115,0.55)]'
                          : 'scale-100 border-[#3f3f46]/90 text-[#d9a773]/55'
                      )}
                    >
                      {step.n}
                    </div>
                    {!isLast ? (
                      <div
                        className="mt-0 w-px flex-1 min-h-[2.75rem] shrink-0 bg-gradient-to-b from-[#d9a773]/38 via-[#3f3f46]/90 to-[#3f3f46]/40"
                        aria-hidden
                      />
                    ) : null}
                  </div>
                  <div
                    className={cn(
                      'min-w-0 flex-1 transition-colors duration-500',
                      !isLast && 'pb-9',
                      stepHot ? 'opacity-100' : 'opacity-80'
                    )}
                  >
                    <p className="font-semibold leading-snug text-[#fafafa]">{step.title}</p>
                    <p className="mt-1 text-sm leading-relaxed text-[#d4d4d8]">{step.desc}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Center — animated QA pipeline diagram */}
        <div className="relative hidden min-h-0 min-w-0 flex-[1.05] basis-0 flex-col items-center justify-center lg:flex">
          <AuthFlowDiagram activePhase={flowPhase} className="w-full max-w-[420px] xl:max-w-[460px] 2xl:max-w-[500px]" />
        </div>

        {/* Right — sign in */}
        <section className="flex min-w-0 flex-1 basis-0 justify-center lg:justify-end xl:pl-6">
          <div className="w-full max-w-[480px] space-y-5 lg:max-w-[min(100%,440px)] xl:max-w-[min(100%,460px)]">
            <header className="space-y-1 text-left">
              <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[#d9a773]">
                Welcome back
              </p>
              <p className="text-lg font-bold tracking-tight text-[#fafafa]">QA Agent</p>
            </header>

            <div
              className={cn(
                'rounded-2xl border border-[#3f3f46] bg-[#27272a] p-6 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.65)] sm:p-8',
                'opacity-0 animate-qa-auth-card-in'
              )}
            >
            <div className="mb-6">
              <h2 className="text-xl font-bold text-[#fafafa]">Sign in</h2>
              <p className="mt-1 text-sm text-[#d4d4d8]">Enter your credentials to continue</p>
            </div>

            <form className="space-y-5" onSubmit={onSubmit} noValidate>
              <div className="space-y-2">
                <label
                  htmlFor="auth-email"
                  className="text-[11px] font-semibold uppercase tracking-wider text-[#d4d4d8]"
                >
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@company.com"
                  className={INPUT_CLASS}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={loading}
                />
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="auth-password"
                  className="text-[11px] font-semibold uppercase tracking-wider text-[#d4d4d8]"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    className={cn(INPUT_CLASS, 'pr-11')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loading}
                  />
                  <button
                    type="button"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-2 text-[#d4d4d8] transition-colors hover:bg-[#18181b] hover:text-[#fafafa]"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error ? (
                <p className="text-sm text-red-400" role="alert">
                  {error}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-[#d4d4d8]">
                  <Checkbox
                    checked={remember}
                    onCheckedChange={(v) => setRemember(v === true)}
                    disabled={loading}
                    className="border-[#52525b] data-[state=checked]:border-[#d9a773] data-[state=checked]:bg-[#d9a773] data-[state=checked]:text-[#1a1a1a]"
                  />
                  Remember me
                </label>
                <Link
                  href="/forgot-password"
                  className="text-sm font-medium text-[#d9a773] underline-offset-4 transition hover:text-[#edc895] hover:underline"
                >
                  Forgot password?
                </Link>
              </div>

              <button
                type="submit"
                disabled={loading}
                className={cn(
                  'relative flex h-11 w-full items-center justify-center rounded-lg text-sm font-bold transition',
                  'bg-[#d9a773] text-[#1a1a1a] hover:bg-[#edc895] hover:shadow-[0_0_28px_-6px_rgba(217,167,115,0.55)] active:scale-[0.99]',
                  'disabled:pointer-events-none disabled:opacity-60'
                )}
              >
                {loading ? (
                  <>
                    <Loader2 className="absolute h-5 w-5 animate-spin" aria-hidden />
                    <span className="opacity-0">Log in</span>
                  </>
                ) : (
                  'Log in'
                )}
              </button>
            </form>

            <p className="mt-6 text-center text-sm text-[#d4d4d8]">
              Don&apos;t have an account?{' '}
              <button
                type="button"
                className="font-semibold text-[#d9a773] underline-offset-4 transition hover:text-[#edc895] hover:underline"
                onClick={() => setSignupHint(true)}
              >
                Sign up
              </button>
            </p>
            {signupHint ? (
              <p className="mt-3 rounded-lg border border-[#d9a773]/25 bg-[#18181b]/80 px-3 py-2 text-center text-xs text-[#d4d4d8]">
                Enterprise signup is coming soon. Contact your organization admin for early access.
              </p>
            ) : null}
            </div>

            {/* Mobile diagram — below card, same column width */}
            <div className="flex justify-center pt-2 lg:hidden">
              <AuthFlowDiagram activePhase={flowPhase} className="w-full max-w-[420px]" />
            </div>
          </div>
        </section>
      </div>

      {/* Bottom accent line */}
      <div
        className="pointer-events-none absolute bottom-0 left-0 right-0 h-px opacity-60 animate-qa-auth-shimmer"
        style={{
          backgroundImage: `linear-gradient(90deg, transparent, ${GOLD}, transparent)`,
        }}
      />
    </div>
  );
}
