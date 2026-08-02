import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuthStore } from '@/core-api/redux/authStore';
import { AuthLayout } from '@/core-ui/layout/AuthLayout';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Checkbox } from '@/core-ui/components/atoms/ui/checkbox';
import { useToast } from '@/core-ui/hooks/use-toast';
import { cn } from '@/core-ui/utils/utils';

interface SignUpPageProps {
  onAccountCreated?: (email: string) => void;
  onLogInClick?: () => void;
}

export function SignUpPage({ onAccountCreated, onLogInClick }: SignUpPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showRepeatPassword, setShowRepeatPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const registerAccount = useAuthStore((s) => s.registerAccount);
  const { toast } = useToast();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim()) {
      setError('Please enter your email');
      return;
    }
    if (!password) {
      setError('Please create a password');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }
    if (password !== repeatPassword) {
      setError('Passwords do not match');
      return;
    }
    if (!agreeTerms) {
      setError('Please agree to the terms of service');
      return;
    }
    setBusy(true);
    const normalizedEmail = email.trim().toLowerCase();
    const result = await registerAccount(normalizedEmail, password);
    setBusy(false);
    if (result.ok) {
      toast({
        title: 'Account created',
        description: 'Your account has been created. Please sign in to continue.',
      });
      onAccountCreated?.(normalizedEmail);
    } else {
      setError(result.message || 'An account with this email already exists');
    }
  };

  /* Card alignment: all inputs use the same width via w-full. Password fields use
     relative wrapper with input + absolute icon so the icon doesn't extend the width. */
  const inputWrapperClass = 'w-full min-w-0';

  const fieldInputClass =
    'w-full h-11 rounded-xl border-border bg-background text-foreground placeholder:text-muted-foreground/50 text-sm focus:border-[#E8B867] focus:ring-[#E8B867]/20 transition-colors';

  return (
    <AuthLayout>
      <div className="box-border w-full max-w-full rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <h3 className="text-xl font-bold text-foreground mb-1">Sign Up</h3>
        <p className="text-sm text-muted-foreground mb-7">Create your account to continue</p>
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="signup-email" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Email
            </Label>
            <div className={inputWrapperClass}>
              <Input
                id="signup-email"
                type="email"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                className={cn('w-full', fieldInputClass)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="signup-password" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Set Password
            </Label>
            <div className={cn(inputWrapperClass, 'relative')}>
              <Input
                id="signup-password"
                type={showPassword ? 'text' : 'password'}
                placeholder="Create a password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                className={cn('w-full pr-10', fieldInputClass)}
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
          <div className="space-y-1.5">
            <Label htmlFor="signup-repeat-password" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Repeat Password
            </Label>
            <div className={cn(inputWrapperClass, 'relative')}>
              <Input
                id="signup-repeat-password"
                type={showRepeatPassword ? 'text' : 'password'}
                placeholder="Repeat your password"
                value={repeatPassword}
                onChange={(e) => setRepeatPassword(e.target.value)}
                autoComplete="new-password"
                className={cn('w-full pr-10', fieldInputClass)}
              />
              <button
                type="button"
                tabIndex={-1}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                onClick={() => setShowRepeatPassword((v) => !v)}
                aria-label={showRepeatPassword ? 'Hide password' : 'Show password'}
              >
                {showRepeatPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <label className="flex items-start gap-2 cursor-pointer text-sm text-muted-foreground">
            <Checkbox
              checked={agreeTerms}
              onCheckedChange={(v) => setAgreeTerms(!!v)}
              className="mt-0.5 shrink-0 rounded border-border"
            />
            <span>I agree to the terms of service</span>
          </label>
          {error && (
            <div className="rounded-lg bg-red-900/20 border border-red-700/40 px-3 py-2">
              <p className="text-xs text-red-400">{error}</p>
            </div>
          )}
          <Button
            type="submit"
            disabled={busy}
            className="w-full h-11 rounded-xl bg-[#C9A55C] hover:bg-[#B8944F] text-[#0A0A0A] font-semibold text-sm border-0 shadow-none transition-colors disabled:opacity-50"
          >
            {busy ? 'Creating account…' : 'Sign Up'}
          </Button>
        </form>
      </div>
      <p className="text-center text-sm text-muted-foreground mt-6">
        Already have an account?{' '}
        <button
          type="button"
          onClick={onLogInClick}
          className="font-semibold text-[#E8B867] hover:text-[#D4A854] transition-colors"
        >
          Log In
        </button>
      </p>
    </AuthLayout>
  );
}
