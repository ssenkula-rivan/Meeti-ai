'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { authApi } from '@/lib/api';
import { Icon } from '@/components/dashboard';
import { ThemeToggle } from '@/components/theme';
import { AuthBrandPanel } from '@/components/auth-brand';
import { LogoMark } from '@/components/logo';

const svg = {
  fill: 'none',
  viewBox: '0 0 24 24',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const EyeIcon = ({ open, className = 'h-5 w-5' }: { open: boolean; className?: string }) =>
  open ? (
    <svg className={className} {...svg}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg className={className} {...svg}>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A9 9 0 0 1 21 12a15 15 0 0 1-3.2 3.9M6.6 6.6A15 15 0 0 0 3 12a9 9 0 0 0 12.5 4.4" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  );

const CheckIcon = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <path d="m5 13 4 4L19 7" />
  </svg>
);

const CheckCircle = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8.5 12.5 2.5 2.5 4.5-5" />
  </svg>
);

const DotIcon = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v5" />
  </svg>
);

type LinkState = 'checking' | 'valid' | 'invalid' | 'unreachable';

function strengthOf(password: string) {
  const checks = {
    length: password.length >= 8,
    mixed: /[A-Za-z]/.test(password) && /\d/.test(password),
    complex: /[^A-Za-z0-9]/.test(password) || (/[a-z]/.test(password) && /[A-Z]/.test(password)),
    long: password.length >= 12,
  };
  const score = Object.values(checks).filter(Boolean).length;
  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong password'];
  return { checks, score, label: password ? labels[score] : '' };
}

function ResetPasswordForm() {
  const router = useRouter();
  const token = useSearchParams().get('token') || '';
  const [linkState, setLinkState] = useState<LinkState>('checking');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const { checks, score, label } = useMemo(() => strengthOf(password), [password]);
  const matches = confirm.length > 0 && password === confirm;

  useEffect(() => {
    if (!token) {
      setLinkState('invalid');
      return;
    }
    let cancelled = false;
    setLinkState('checking');
    authApi
      .resetLinkStatus(token)
      .then((res) => {
        if (cancelled) return;
        setLinkState(res.data.valid ? 'valid' : 'invalid');
        setMaskedEmail(res.data.email_masked || '');
      })
      .catch((err: any) => {
        if (cancelled) return;
        const status = err?.response?.status;
        setLinkState(!status || status >= 500 ? 'unreachable' : 'invalid');
      });
    return () => {
      cancelled = true;
    };
  }, [token, attempt]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!checks.length || !checks.mixed) {
      setError('Use at least 8 characters, with a letter and a number.');
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match yet.');
      return;
    }
    setLoading(true);
    try {
      await authApi.resetPassword(token, password);
      setDone(true);
      setError('');
    } catch (err: any) {
      const status = err?.response?.status;
      const serverMsg = err?.response?.data?.error;
      if (status && status < 500) {
        setError(serverMsg || 'Meeti could not reset this password. Check the details and try again.');
      } else if (status) {
        setError('Meeti is having trouble right now, so your password was not changed. Try again in a moment.');
      } else {
        setError('Could not reach Meeti. Check your connection and try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const fieldCls =
    'block w-full rounded-xl border border-border bg-card px-3.5 py-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20';

  if (linkState === 'checking') {
    return <p className="mt-8 text-sm text-muted-foreground">Checking your reset link…</p>;
  }

  if (linkState === 'unreachable') {
    return (
      <div className="mt-8 space-y-5">
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="flex items-center gap-2 font-semibold">Meeti could not check this link</p>
          <p className="mt-1.5 leading-relaxed">
            Neither the page nor the Meeti server answered, so no password was changed and the link is still
            unused. Try again in a moment.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-border px-4 py-3 text-sm font-semibold transition hover:bg-surface-soft"
        >
          Try again
        </button>
      </div>
    );
  }

  if (linkState === 'invalid') {
    return (
      <div className="mt-8 space-y-6">
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          <p className="flex items-center gap-2 font-semibold">This reset link is not usable</p>
          <p className="mt-1.5 leading-relaxed">
            Reset links work once and expire after an hour. Request a new link and open the latest email.
          </p>
        </div>
        <Link
          href="/forgot-password"
          className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80"
        >
          Send a new reset link <Icon.Arrow className="h-4 w-4" />
        </Link>
      </div>
    );
  }

  if (done) {
    return (
      <div className="mt-8 space-y-6">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <p className="flex items-center gap-2 text-base font-semibold text-emerald-700 dark:text-emerald-200">
            <CheckCircle /> Password updated
          </p>
          <p className="mt-2 text-sm leading-relaxed text-emerald-700/90 dark:text-emerald-200/80">
            Your new password is ready. For your security, sign in again with your new password to return to your
            workspace.
          </p>
          <button
            type="button"
            onClick={() => router.push('/login')}
            className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 hover:opacity-80 dark:text-emerald-200"
          >
            Continue to log in <Icon.Arrow className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-5">
      {maskedEmail && (
        <p className="text-sm text-muted-foreground">
          You are setting a new password for{' '}
          <span className="font-semibold text-foreground">{maskedEmail}</span>.
        </p>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </div>
      )}

      <div>
        <label htmlFor="password" className="mb-1.5 block text-sm font-semibold">
          New password
        </label>
        <div className="relative">
          <input
            id="password"
            name="new-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={`${fieldCls} pr-11`}
            placeholder="At least 8 characters"
          />
          <button
            type="button"
            onClick={() => setShowPassword((value) => !value)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-muted-foreground hover:text-foreground"
          >
            <EyeIcon open={showPassword} />
          </button>
        </div>

        <div className="mt-3 flex gap-1.5" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <span
              key={index}
              className={`h-1 flex-1 rounded-full ${
                index < score ? 'bg-emerald-500' : 'bg-border'
              }`}
            />
          ))}
        </div>
        <p className={`mt-2 text-sm font-semibold ${score >= 3 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}>
          {label}
        </p>

        <ul className="mt-2 space-y-1.5 text-sm">
          <li className="flex items-center gap-2">
            <span className={checks.length ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>
              <CheckIcon />
            </span>
            <span className={checks.length ? '' : 'text-muted-foreground'}>At least 8 characters</span>
          </li>
          <li className="flex items-center gap-2">
            <span className={checks.mixed ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>
              <CheckIcon />
            </span>
            <span className={checks.mixed ? '' : 'text-muted-foreground'}>Includes a letter and a number</span>
          </li>
          <li className="flex items-center gap-2" title="Meeti checks this when you save.">
            <span className="text-muted-foreground">
              <DotIcon />
            </span>
            <span className="text-muted-foreground">Different from your current password</span>
          </li>
        </ul>
      </div>

      <div>
        <label htmlFor="confirm" className="mb-1.5 block text-sm font-semibold">
          Confirm new password
        </label>
        <div className="relative">
          <input
            id="confirm"
            name="confirm-password"
            type={showConfirm ? 'text' : 'password'}
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            className={`${fieldCls} pr-11`}
            placeholder="Repeat it once more"
          />
          <button
            type="button"
            onClick={() => setShowConfirm((value) => !value)}
            aria-label={showConfirm ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-muted-foreground hover:text-foreground"
          >
            <EyeIcon open={showConfirm} />
          </button>
        </div>
        <p className={`mt-2 text-sm ${matches ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}>
          {matches ? 'Passwords match.' : confirm ? 'Passwords do not match yet.' : 'Type it again to confirm.'}
        </p>
      </div>

      <button
        type="submit"
        disabled={loading}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3.5 text-sm font-semibold text-primary-foreground shadow-card transition hover:opacity-90 disabled:opacity-60"
      >
        {loading ? 'Saving…' : 'Reset password'}
      </button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="flex min-h-screen flex-col bg-card text-foreground">
      <header className="flex items-center justify-between border-b border-border px-6 py-5 lg:px-10">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark className="h-9 w-9" />
          <span className="text-xl font-bold tracking-tight">Meeti</span>
        </Link>
        <div className="flex items-center gap-4">
          <ThemeToggle />
          <span className="hidden text-sm text-muted-foreground sm:inline">Need help signing in?</span>
          <Link
            href="/dashboard/support"
            className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80"
          >
            Help &amp; support <Icon.Arrow className="h-4 w-4" />
          </Link>
        </div>
      </header>

      <div className="flex flex-1">
        <div className="hidden lg:block lg:w-1/2">
          <AuthBrandPanel
            eyebrow="Your AI meeting assistant"
            headline={
              <>
                Back to the
                <br />
                conversations that
                <br />
                matter.
              </>
            }
            sub="Choose a new password, then return to your meetings and next steps."
          />
        </div>

        <div className="flex w-full items-center justify-center px-6 py-12 lg:w-1/2 lg:px-12">
          <div className="w-full max-w-md">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Choose a new password</p>
            <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">A little more peace of mind.</h1>
            <Suspense fallback={<p className="mt-2 text-muted-foreground">Loading your reset link…</p>}>
              <ResetPasswordForm />
            </Suspense>

            <div className="mt-10">
              <h2 className="text-sm font-bold">Link expired or already used?</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                Request a new reset link and open the latest email. If your passwords don’t match, re-enter the
                confirmation before saving.
              </p>
              <Link
                href="/forgot-password"
                className="mt-1.5 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80"
              >
                Send a new reset link <Icon.Arrow className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      </div>

      <footer className="flex flex-col items-center justify-between gap-3 border-t border-border px-6 py-5 text-sm text-muted-foreground sm:flex-row lg:px-10">
        <span>© 2026 Meeti</span>
        <div className="flex gap-6">
          <Link href="/privacy" className="hover:text-foreground">
            Privacy policy
          </Link>
          <Link href="/terms" className="hover:text-foreground">
            Terms of service
          </Link>
          <Link href="/dashboard/support" className="hover:text-foreground">
            Help &amp; support
          </Link>
        </div>
      </footer>
    </div>
  );
}
