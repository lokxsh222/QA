import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuthStore } from '@/core-api/redux/authStore';
import { AuthLayout } from '@/core-ui/layout/AuthLayout';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Checkbox } from '@/core-ui/components/atoms/ui/checkbox';
import { useToast } from '@/core-ui/hooks/use-toast';
import { clearStoredJiraAccessToken, apiFetchInit } from '@/core-api/api/axiosInstance';
import { setJiraGatePassed } from '@/core-ui/utils/jiraConnectGate';

const REMEMBER_EMAIL_KEY = 'ba_login_email';
const ATLASSIAN_FORGOT_PASSWORD = 'https://id.atlassian.com/login/resetpassword';

interface LoginPageProps {
  onSignUpClick?: () => void;
  initialEmail?: string;
  accountCreated?: boolean;
}

export function LoginPage({ onSignUpClick, initialEmail, accountCreated }: LoginPageProps) {
  const [email, setEmail] = useState(() => {
    if (initialEmail) return initialEmail;
    try {
      return localStorage.getItem(REMEMBER_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return !!localStorage.getItem(REMEMBER_EMAIL_KEY);
    } catch {
      return false;
    }
  });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const localLogin = useAuthStore((s) => s.localLogin);
  const completeLoginFromToken = useAuthStore((s) => s.completeLoginFromToken);
  const { toast } = useToast();

  React.useEffect(() => {
    if (initialEmail) {
      setEmail(initialEmail);
      setRememberMe(true);
    }
  }, [initialEmail]);

  /** Warn early if the Express API is not reachable (common when server is stopped). */
  React.useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/clear-session', apiFetchInit())
      .then((res) => {
        if (!cancelled && !res.ok) {
          setError(
            'BA server is not responding. Run bash start_ui.sh from the repo root, then open http://localhost:8080',
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(
            'Cannot reach the BA server. Run bash start_ui.sh from the repo root, then open http://localhost:8080',
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** OAuth callback (?token= / ?oauth=error) */
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    const oauth = params.get('oauth');

    if (!token && oauth !== 'error') return;

    window.history.replaceState({}, '', window.location.pathname);

    if (oauth === 'error') {
      clearStoredJiraAccessToken();
      useAuthStore.setState({
        isLoggedIn: false,
        email: null,
        userId: null,
        jiraAccessToken: null,
        jiraConnected: false,
      });
      const reason = params.get('reason') || 'login_failed';
      if (
        reason.includes('issuer certificate') ||
        reason.includes('UNABLE_TO_GET_ISSUER') ||
        reason === 'ssl_certificate'
      ) {
        setError(
          'Atlassian sign-in failed due to corporate SSL (certificate error). Pull the latest code, restart bash start_ui.sh, and try again.',
        );
        return;
      }
      if (reason === 'atlassian_account_mismatch') {
        const expected = params.get('expected') || 'the email you entered';
        const signedInAs = params.get('signedInAs') || 'another account';
        setError(
          `Atlassian signed you in as ${signedInAs}, not ${expected}. ` +
            'On the Atlassian screen choose Add another account, sign in with the correct email, then Accept.',
        );
        return;
      }
      setError(`Sign-in failed: ${reason.replace(/_/g, ' ')}`);
      return;
    }

    if (token) {
      setBusy(true);
      void completeLoginFromToken(token)
        .then((ok) => {
          if (!ok) {
            setError('Sign-in failed. Please try again.');
            return;
          }
          setJiraGatePassed(false);
          const { displayName, email: signedInEmail } = useAuthStore.getState();
          toast({
            title: 'Signed in',
            description: signedInEmail
              ? `Signed in as ${displayName || signedInEmail} (${signedInEmail})`
              : `Signed in as ${displayName || 'your account'}`,
          });
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
        })
        .finally(() => setBusy(false));
    }
  }, [completeLoginFromToken, toast]);

  const inputClass =
    'w-full h-11 rounded-xl border-border bg-background text-foreground placeholder:text-muted-foreground/50 text-sm focus:border-[#E8B867] focus:ring-[#E8B867]/20 transition-colors';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim()) {
      setError('Please enter your email');
      return;
    }
    if (!password) {
      setError('Please enter your password');
      return;
    }
    setBusy(true);
    try {
      if (rememberMe) {
        try {
          localStorage.setItem(REMEMBER_EMAIL_KEY, email.trim().toLowerCase());
        } catch {
          /* ignore */
        }
      } else {
        try {
          localStorage.removeItem(REMEMBER_EMAIL_KEY);
        } catch {
          /* ignore */
        }
      }

      const result = await localLogin(email.trim(), password);
      if (!result.ok) {
        setError(result.message || 'Sign in failed');
        setBusy(false);
        return;
      }

      setJiraGatePassed(false);

      const { displayName, email: signedInEmail } = useAuthStore.getState();
      toast({
        title: 'Signed in',
        description: signedInEmail
          ? `Welcome, ${displayName || signedInEmail}`
          : `Welcome, ${displayName || 'your account'}`,
      });
      setBusy(false);
    } catch {
      setError('Network error. Please try again.');
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <div className="box-border w-full max-w-full rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <h3 className="text-xl font-bold text-foreground mb-1">Sign in</h3>
        <p className="text-sm text-muted-foreground mb-7">Enter your credentials to continue</p>

        {accountCreated && (
          <div className="rounded-lg bg-emerald-900/20 border border-emerald-700/40 px-3 py-2 mb-5">
            <p className="text-xs text-emerald-400">
              Account created successfully. Please sign in below to continue.
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-1.5">
            <Label
              htmlFor="login-email"
              className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Email
            </Label>
            <Input
              id="login-email"
              type="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className={inputClass}
              disabled={busy}
            />
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor="login-password"
              className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Password
            </Label>
            <div className="relative w-full">
              <Input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                className={`${inputClass} pr-10`}
                disabled={busy}
              />
              <button
                type="button"
                tabIndex={-1}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex items-center gap-2 cursor-pointer text-sm text-muted-foreground">
              <Checkbox
                checked={rememberMe}
                onCheckedChange={(v) => setRememberMe(!!v)}
                className="rounded border-border"
                disabled={busy}
              />
              Remember me
            </label>
            <a
              href={ATLASSIAN_FORGOT_PASSWORD}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-medium text-[#E8B867] hover:text-[#D4A854] transition-colors"
            >
              Forgot password?
            </a>
          </div>

          {error && (
            <div className="rounded-lg bg-red-900/20 border border-red-700/40 px-3 py-2">
              <p className="text-xs text-red-400">{error}</p>
            </div>
          )}

          {busy && (
            <p className="text-xs text-muted-foreground text-center">Signing in…</p>
          )}

          <Button
            type="submit"
            disabled={busy}
            className="w-full h-11 rounded-xl bg-[#C9A55C] hover:bg-[#B8944F] text-[#0A0A0A] font-semibold text-sm border-0 shadow-none transition-colors"
          >
            {busy ? 'Signing in…' : 'Log in'}
          </Button>
        </form>

        <p className="text-center text-sm text-muted-foreground mt-6">
          Don&apos;t have an account?{' '}
          <button
            type="button"
            disabled={busy}
            onClick={onSignUpClick}
            className="font-semibold text-[#E8B867] hover:text-[#D4A854] transition-colors disabled:opacity-50"
          >
            Sign up
          </button>
        </p>
      </div>
    </AuthLayout>
  );
}
