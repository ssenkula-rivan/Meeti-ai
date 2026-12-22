'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LogoMark } from '@/components/logo';
import { useGoogleCallback } from '@/lib/google-connect';

export default function GoogleCallbackPage() {
  const router = useRouter();
  const redirect = useCallback((target: string) => router.replace(target), [router]);
  const { busy, message } = useGoogleCallback(redirect);

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-soft px-4 text-foreground">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 text-center shadow-card">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <LogoMark className="h-9 w-9" />
          <span className="text-xl font-bold tracking-tight">Meeti</span>
        </div>

        {busy ? (
          <>
            <div className="mx-auto mb-5 h-8 w-8 animate-spin rounded-full border-2 border-border border-t-primary" />
            <h1 className="text-lg font-semibold">Connecting your Google account</h1>
            <p className="mt-2 text-sm text-muted-foreground">This closes itself once Google replies.</p>
          </>
        ) : (
          <>
            <h1 className="text-lg font-semibold">Google did not finish</h1>
            <p className="mt-2 text-sm text-muted-foreground">{message}</p>
            <div className="mt-6 flex flex-col gap-2">
              <Link
                href="/dashboard"
                className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90"
              >
                Go to dashboard
              </Link>
              <Link
                href="/login"
                className="w-full rounded-xl border border-border px-4 py-3 text-sm font-semibold text-foreground transition hover:bg-surface-soft"
              >
                Back to sign in
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
