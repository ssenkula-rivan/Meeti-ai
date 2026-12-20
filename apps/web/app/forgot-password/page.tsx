'use client';

import { useEffect, useState } from 'react';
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

const KeyIcon = ({ className = 'h-6 w-6' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <circle cx="8" cy="15" r="4.5" />
    <path d="m11.2 11.8 8-8" />
    <path d="m17 6 2.5 2.5" />
    <path d="m14.5 8.5 2.5 2.5" />
  </svg>
);

const MailIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3.5 7 8.5 6 8.5-6" />
  </svg>
);

const ExternalIcon = ({ className = 'h-3.5 w-3.5' }: { className?: string }) => (
  <svg className={className} {...svg}>
    <path d="M7 17 17 7" />
    <path d="M9 7h8v8" />
  </svg>
);

function maskAddress(email: string) {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  return `${local.slice(0, 1)}•••••@${domain}`;
}

function clockText(seconds: number) {
  const safe = Math.max(0, seconds);
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [timer, setTimer] = useState(0);
  const [mailReady, setMailReady] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (timer === 0) return;
    const id = setInterval(() => setTimer((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(id);
  }, [timer]);

  const submitAddress = async (address: string) => {
    setError('');
    setLoading(true);
    try {
      const res = await authApi.forgotPassword(address);
      setSentTo(address);
      setMailReady(Boolean(res.data.delivery_configured));
      setTimer(res.data.retry_after_seconds || 60);
    } catch (err: any) {
      const status = err?.response?.status;
      const serverMsg = err?.response?.data?.error;
      if (status && status < 500) {
        setError(serverMsg || 'Meeti could not process that request. Check the address and try again.');
      } else if (status) {
        setError('Meeti is having trouble right now, so no reset email was sent. Try again in a moment.');
      } else {
        setError('Could not reach Meeti. Check your connection and try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const submit = async (event: React.SyntheticEvent) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const typed = String(new FormData(form).get('email') || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(typed)) {
      setError('Enter a valid email address, like you@company.com.');
      return;
    }
    setEmail(typed);
    await submitAddress(typed);
  };

  const startOver = () => {
    setSentTo('');
    setTimer(0);
    setError('');
  };

  return (
    <div className="flex min-h-screen flex-col bg-card text-foreground">
      <header className="flex items-center justify-between border-b border-border px-6 py-5 lg:px-10">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark className="h-9 w-9" />
          <span className="text-xl font-bold tracking-tight">Meeti</span>
        </Link>
        <div className="flex items-center gap-4">
          <ThemeToggle />
          <span className="hidden text-sm text-muted-foreground sm:inline">Remember your password?</span>
          <Link
            href="/login"
            className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80"
          >
            Log in <Icon.Arrow className="h-4 w-4" />
          </Link>
        </div>
      </header>

      <div className="flex flex-1">
        <div className="hidden lg:block lg:w-1/2">
          <AuthBrandPanel
            eyebrow="Your AI meeting assistant"
            headline={
              <>
                A fresh start,
                <br />
                without losing a
                <br />
                thing.
              </>
            }
            sub="Get back to your workspace. Your meetings and notes will be right where you left them."
          />
        </div>

        <div className="flex w-full items-center justify-center px-6 py-12 lg:w-1/2 lg:px-12">
          <div className="w-full max-w-md">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <KeyIcon />
            </span>
            <p className="mt-6 text-xs font-semibold uppercase tracking-widest text-primary">Account recovery</p>
            <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Forgot your password?</h1>
            <p className="mt-2 text-muted-foreground">
              It happens. Enter the email address you use for Meeti and we’ll help you reset it.
            </p>

            {sentTo ? (
              <div className="mt-8 space-y-5">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                  <p className="flex items-center gap-2 text-base font-semibold text-emerald-700 dark:text-emerald-200">
                    <MailIcon className="h-5 w-5" /> Check your inbox
                  </p>
                  <p className="mt-2 text-sm leading-relaxed text-emerald-700/90 dark:text-emerald-200/80">
                    If an account exists for {maskAddress(sentTo)}, you’ll receive a password reset link. Open the
                    latest email to choose a new password.
                  </p>
                  <div className="mt-4 flex items-center justify-between gap-4 text-sm">
                    <span className="text-emerald-700/80 dark:text-emerald-200/70">
                      {timer > 0 ? `Send again in ${clockText(timer)}` : 'You can request another link now.'}
                    </span>
                    <button
                      type="button"
                      onClick={startOver}
                      className="font-semibold text-emerald-700 hover:opacity-80 dark:text-emerald-200"
                    >
                      Change email
                    </button>
                  </div>
                </div>

                {!mailReady && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    This server is not configured to send email yet, so the link cannot be delivered. Contact
                    support to recover your account.
                  </div>
                )}

                {timer === 0 && (
                  <button
                    type="button"
                    onClick={() => void submitAddress(email.trim())}
                    disabled={loading || !email.includes('@')}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-border px-4 py-3 text-sm font-semibold transition hover:bg-surface-soft disabled:opacity-60"
                  >
                    {loading ? 'Sending…' : 'Send another link'}
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={submit} className="mt-8 space-y-5">
                {error && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
                    {error}
                  </div>
                )}

                <div>
                  <label htmlFor="email" className="mb-1.5 block text-sm font-semibold">
                    Email address
                  </label>
                  <div className="relative">
                    <input
                      id="email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className="block w-full rounded-xl border border-border bg-card px-3.5 py-3 pr-11 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20"
                      placeholder="mobile@studio.design"
                    />
                    <span className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-muted-foreground">
                      <MailIcon className="h-5 w-5" />
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3.5 text-sm font-semibold text-primary-foreground shadow-card transition hover:opacity-90 disabled:opacity-60"
                >
                  <Icon.Arrow className="h-4 w-4" /> {loading ? 'Sending…' : 'Send reset link'}
                </button>
              </form>
            )}

            <div className="mt-6 rounded-xl bg-primary/5 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-primary">No email yet?</p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                Check spam or junk and make sure the address is correct. If you normally use Google, continue with
                that provider instead.
              </p>
              <Link
                href="/login"
                className="mt-1.5 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80"
              >
                Back to all login options <Icon.Arrow className="h-4 w-4" />
              </Link>
            </div>

            <div className="mt-6 text-center">
              <Link
                href="/dashboard/support"
                className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80"
              >
                Can’t access your email? Contact support <ExternalIcon />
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
