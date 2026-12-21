'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { authApi, oauthApi, setAuthToken } from '@/lib/api';
import { Icon } from '@/components/dashboard';
import { ThemeToggle } from '@/components/theme';
import { AuthBrandPanel } from '@/components/auth-brand';
import { LogoMark } from '@/components/logo';

const eyeSvg = {
  fill: 'none',
  viewBox: '0 0 24 24',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const greetings = [
  'Good to see you again!',
  'Great to have you here!',
  'Ready to make every meeting count?',
  'Your workspace awaits.',
  'Let’s turn conversations into action.',
  'Pick up where you left off.',
  'Your ideas deserve great notes.',
  'Stay focused. Stay organized.',
  'Every great idea starts with a conversation.',
  'Make today more productive.',
  'Your meetings, notes and ideas—all in one place.',
  'Turn every discussion into meaningful progress.',
  'Ready for another productive day?',
  'Let’s make your next meeting meaningful.',
  'Your next great idea starts here.',
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [greetingIndex, setGreetingIndex] = useState(0);

  useEffect(() => {
    const hold = 3600 + greetings[greetingIndex].length * 55;
    const timer = setTimeout(() => setGreetingIndex((value) => (value + 1) % greetings.length), hold);
    return () => clearTimeout(timer);
  }, [greetingIndex]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const response = await authApi.login(email, password);
      setAuthToken(response.data.token, remember);
      router.push('/onboarding');
    } catch (err: any) {
      setError(err.response?.data?.error || 'We couldn’t sign you in. Check your details and try again.');
    } finally {
      setLoading(false);
    }
  };

  const startGoogle = async () => {
    setError('');
    try {
      const res = await oauthApi.getGoogleUrl('basic');
      window.location.href = res.data.authUrl;
    } catch (err: any) {
      const serverMsg: string | undefined = err?.response?.data?.error;
      if (!err?.response) {
        setError('Could not reach the Meeti server. Check your connection and try again.');
      } else if (err.response.status === 500) {
        setError('Google sign-in is not configured on this server yet.');
      } else {
        setError(serverMsg || 'Google sign-in failed. Please try again.');
      }
    }
  };

  const fieldCls =
    'block w-full rounded-xl border border-border bg-card px-3.5 py-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20';

  return (
    <div className="flex min-h-screen flex-col bg-card text-foreground">
      <header className="flex items-center justify-between border-b border-border px-6 py-5 lg:px-10">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark className="h-9 w-9" />
          <span className="text-xl font-bold tracking-tight">Meeti</span>
        </Link>
        <div className="flex items-center gap-4">
          <ThemeToggle />
          <span className="hidden text-sm text-muted-foreground sm:inline">New to Meeti?</span>
          <Link href="/register" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80">
            Sign up <Icon.Arrow className="h-4 w-4" />
          </Link>
        </div>
      </header>

      <div className="flex flex-1">
        <div className="hidden lg:block lg:w-1/2">
          <AuthBrandPanel
            eyebrow="Your AI meeting assistant"
            headline={<>Pick up where<br />you left off.</>}
            sub="Your meetings, notes and next steps. All together in your workspace."
          />
        </div>

        <div className="flex w-full items-center justify-center px-6 py-12 lg:w-1/2 lg:px-12">
          <div className="w-full max-w-md">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Welcome back</p>
            <h1 className="mt-3 grid text-3xl font-bold tracking-tight sm:text-4xl">
              {greetings.map((line, index) => (
                <span
                  key={line}
                  aria-hidden={index === greetingIndex ? undefined : true}
                  className={index === greetingIndex ? 'meeti-greeting col-start-1 row-start-1' : 'invisible col-start-1 row-start-1'}
                >
                  {line}
                </span>
              ))}
            </h1>
            <p className="mt-2 text-muted-foreground">Log in to keep your conversations moving forward.</p>

            <button
              type="button"
              onClick={startGoogle}
              className="mt-8 flex w-full items-center justify-center gap-2.5 rounded-xl border border-border bg-card px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-soft"
            >
              <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.2-2.1H12v4h6.5c-.1 1-.8 2.6-2.3 3.6l3.5 2.7c2.1-1.9 3.3-4.7 3.3-8.2z" />
                <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.5-2.7c-1 .7-2.2 1.1-4.4 1.1-2.5 0-4.6-1.7-5.4-4l-3.6 2.8C4.8 21.3 8.2 24 12 24z" />
                <path fill="#FBBC05" d="M6.6 15.5c-.4-1.2-.6-2.3-.6-3.5s.2-2.4.6-3.5L3 5.7C1.9 7.5 1.2 9.7 1.2 12s.7 4.5 1.8 6.3l3.6-2.8z" />
                <path fill="#EA4335" d="M12 4.8c1.9 0 3.2.8 3.9 1.5l3.2-3.1C17.9 1.6 15.2.5 12 .5 8.2.5 4.8 3.2 3 5.7l3.6 2.8c.8-2.3 2.9-3.7 5.4-3.7z" />
              </svg>
              Google
            </button>

            <div className="my-6 flex items-center gap-4 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or log in with
              <span className="h-px flex-1 bg-border" />
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
                  {error}
                </div>
              )}

              <div>
                <label htmlFor="email" className="mb-1.5 block text-sm font-semibold text-foreground">
                  Email address
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={fieldCls}
                  placeholder="you@studio.design"
                />
              </div>

              <div>
                <label htmlFor="password" className="mb-1.5 block text-sm font-semibold text-foreground">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${fieldCls} pr-11`}
                    placeholder="Your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-muted-foreground hover:text-foreground"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? (
                      <svg className="h-5 w-5" {...eyeSvg}><path d="M3 3l18 18" /><path d="M10.6 5.1A9 9 0 0 1 21 12a15 15 0 0 1-3.2 3.9M6.6 6.6A15 15 0 0 0 3 12a9 9 0 0 0 12.5 4.4" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>
                    ) : (
                      <svg className="h-5 w-5" {...eyeSvg}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    className="h-4 w-4 rounded border-border accent-[hsl(var(--primary))]"
                  />
                  Remember this session
                </label>
                <Link
                  href="/forgot-password"
                  className="text-sm font-semibold text-primary hover:opacity-80"
                >
                  Forgot password?
                </Link>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3.5 text-sm font-semibold text-primary-foreground shadow-card transition hover:opacity-90 disabled:opacity-60"
              >
                {loading ? 'Signing in…' : <><Icon.Arrow className="h-4 w-4" /> Log in</>}
              </button>
            </form>

            <p className="mt-8 text-center text-sm text-muted-foreground">
              Don’t have an account?{' '}
              <Link href="/register" className="font-semibold text-primary hover:opacity-80">
                Create an account
              </Link>
            </p>
          </div>
        </div>
      </div>

      <footer className="flex flex-col items-center justify-between gap-3 border-t border-border px-6 py-5 text-sm text-muted-foreground sm:flex-row lg:px-10">
        <span>© 2026 Meeti</span>
        <div className="flex gap-6">
          <Link href="/privacy" className="hover:text-foreground">Privacy policy</Link>
          <Link href="/terms" className="hover:text-foreground">Terms of service</Link>
          <Link href="/dashboard/support" className="hover:text-foreground">Help &amp; support</Link>
        </div>
      </footer>
    </div>
  );
}
