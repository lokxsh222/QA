import { useState, type FormEvent } from 'react';
import { ArrowLeft, Loader2, MailCheck } from 'lucide-react';
import { Link } from 'wouter';
import { cn } from '@/lib/utils';
import { AuthAmbientBackdrop } from '@/pages/auth/AuthAmbientBackdrop';
import { AuthBrandLockup } from '@/pages/auth/AuthBrandLockup';

const INPUT_CLASS =
  'w-full rounded-lg border border-[#3f3f46] bg-[#18181b] px-3 py-2.5 text-sm text-[#fafafa] placeholder:text-[#71717a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a773]/45 transition-shadow';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const trimmed = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Please enter a valid email address.');
      return;
    }
    setLoading(true);
    await new Promise((r) => setTimeout(r, 1000));
    setLoading(false);
    setSent(true);
  }

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#0b0b0d] text-[#fafafa]">
      <AuthAmbientBackdrop />

      <div className="relative z-10 mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-16 sm:px-6">
        <Link
          href="/"
          className="mb-8 inline-flex items-center gap-2 text-sm font-medium text-[#d4d4d8] transition hover:text-[#d9a773]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to sign in
        </Link>

        <AuthBrandLockup subtitle="Reset your access" />

        <div
          className={cn(
            'rounded-2xl border border-[#3f3f46] bg-[#27272a] p-6 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.65)] sm:p-8',
            'opacity-0 animate-qa-auth-card-in'
          )}
        >
          {!sent ? (
            <>
              <h1 className="text-xl font-bold text-[#fafafa]">Forgot password</h1>
              <p className="mt-2 text-sm leading-relaxed text-[#d4d4d8]">
                Enter the email you use for QA Agent. We&apos;ll send reset instructions
                (demo — no email is actually sent).
              </p>

              <form className="mt-6 space-y-5" onSubmit={onSubmit} noValidate>
                <div className="space-y-2">
                  <label
                    htmlFor="reset-email"
                    className="text-[11px] font-semibold uppercase tracking-wider text-[#d4d4d8]"
                  >
                    Email
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    autoComplete="email"
                    placeholder="name@company.com"
                    className={INPUT_CLASS}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={loading}
                  />
                </div>

                {error ? (
                  <p className="text-sm text-red-400" role="alert">
                    {error}
                  </p>
                ) : null}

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
                      <span className="opacity-0">Send reset link</span>
                    </>
                  ) : (
                    'Send reset link'
                  )}
                </button>
              </form>
            </>
          ) : (
            <div className="text-center">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-[#d9a773]/35 bg-[#18181b]">
                <MailCheck className="h-7 w-7 text-[#d9a773]" aria-hidden />
              </div>
              <h2 className="text-lg font-bold text-[#fafafa]">Check your inbox</h2>
              <p className="mt-2 text-sm text-[#d4d4d8]">
                If <span className="font-medium text-[#fafafa]">{email.trim()}</span> is registered,
                you&apos;ll receive reset instructions shortly.
              </p>
              <Link
                href="/"
                className="mt-6 inline-flex text-sm font-semibold text-[#d9a773] underline-offset-4 hover:text-[#edc895] hover:underline"
              >
                Return to sign in
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
