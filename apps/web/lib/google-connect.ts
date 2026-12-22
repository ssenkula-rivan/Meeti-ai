'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthToken, oauthApi, setAuthToken, type GoogleScopes } from './api';

export type GoogleFlow = 'login' | 'connect';
export type GoogleNotice = 'connected' | 'failed' | 'denied' | 'mismatch' | '';
export type GoogleOutcome =
  | { kind: 'exchange'; code: string; flow: GoogleFlow; returnTo: string }
  | { kind: 'denied' }
  | { kind: 'mismatch' }
  | { kind: 'idle' };

export interface GoogleIntent {
  flow: GoogleFlow;
  state: string;
  returnTo: string;
}

const INTENT_KEY = 'google_oauth_intent';
const NOTICES: GoogleNotice[] = ['connected', 'failed', 'denied', 'mismatch'];

export const GOOGLE_NOTICE_COPY: Record<Exclude<GoogleNotice, ''>, string> = {
  connected: 'Google account connected.',
  failed: 'Google did not finish connecting. Open Integrations to try again.',
  denied: 'Google sign-in was cancelled, so nothing was connected.',
  mismatch: 'The Google response did not match this browser, so it was rejected. Try again.',
};

export function isSafeReturnPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('://') && !path.includes('\\');
}

export function serializeGoogleIntent(intent: GoogleIntent): string {
  return JSON.stringify({
    flow: intent.flow,
    state: intent.state,
    returnTo: isSafeReturnPath(intent.returnTo) ? intent.returnTo : '/',
  });
}

export function parseGoogleIntent(raw: string | null): GoogleIntent | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GoogleIntent>;
    if (parsed?.flow !== 'login' && parsed?.flow !== 'connect') return null;
    if (typeof parsed.state !== 'string') return null;
    if (typeof parsed.returnTo !== 'string' || !isSafeReturnPath(parsed.returnTo)) return null;
    return { flow: parsed.flow, state: parsed.state, returnTo: parsed.returnTo };
  } catch {
    return null;
  }
}

export function readAuthCode(search: string): string {
  const params = new URLSearchParams(search);
  if (params.get('error')) return '';
  return params.get('code') || '';
}

export function stripAuthCode(search: string): string {
  const params = new URLSearchParams(search);
  params.delete('code');
  params.delete('state');
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function resolveGoogleOutcome(
  search: string,
  intent: GoogleIntent | null,
  hasSession: boolean
): GoogleOutcome {
  const params = new URLSearchParams(search);
  if (params.get('error')) return { kind: 'denied' };
  const code = params.get('code') || '';
  if (!code) return { kind: 'idle' };
  if (intent && intent.state && params.get('state') !== intent.state) return { kind: 'mismatch' };
  if (intent) return { kind: 'exchange', code, flow: intent.flow, returnTo: intent.returnTo };
  return {
    kind: 'exchange',
    code,
    flow: hasSession ? 'connect' : 'login',
    returnTo: hasSession ? '/dashboard/settings' : '/dashboard',
  };
}

export function readGoogleNotice(search: string): GoogleNotice {
  const value = new URLSearchParams(search).get('google') || '';
  return (NOTICES as string[]).includes(value) ? (value as GoogleNotice) : '';
}

export function withGoogleNotice(path: string, notice: GoogleNotice): string {
  const [base, hash = ''] = path.split('#');
  const params = new URLSearchParams(base.includes('?') ? base.slice(base.indexOf('?') + 1) : '');
  params.set('google', notice);
  const query = params.toString();
  const stem = base.includes('?') ? base.slice(0, base.indexOf('?')) : base;
  return `${stem}?${query}${hash ? `#${hash}` : ''}`;
}

export function connectFailureMessage(error: unknown): string {
  const err = error as { response?: { status?: number; data?: { error?: string } } };
  if (!err?.response) return 'Could not reach the Meeti server, so Google was not connected.';
  if (err.response.status === 401) return 'Your Meeti session has expired. Sign in again to connect Google.';
  if (err.response.status === 500) return 'Google sign-in is not configured on this server yet, so nothing was connected.';
  return err.response.data?.error || 'Google did not finish connecting the account. Try again.';
}

export function loginFailureMessage(error: unknown): string {
  const err = error as { response?: { status?: number; data?: { error?: string } } };
  if (!err?.response) return 'Could not reach the Meeti server, so you were not signed in.';
  if (err.response.status === 500) return 'Google sign-in is not configured on this server yet.';
  return err.response.data?.error || 'Google did not finish signing you in. Try again.';
}

export function rememberGoogleIntent(intent: GoogleIntent): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(INTENT_KEY, serializeGoogleIntent(intent));
}

export function takeGoogleIntent(): GoogleIntent | null {
  if (typeof window === 'undefined') return null;
  const raw = window.sessionStorage.getItem(INTENT_KEY);
  if (raw) window.sessionStorage.removeItem(INTENT_KEY);
  return parseGoogleIntent(raw);
}

export async function beginGoogleRedirect(
  scopes: GoogleScopes,
  intent: Omit<GoogleIntent, 'state'>
): Promise<string> {
  const response = await oauthApi.getGoogleUrl(scopes);
  const authUrl: string | undefined = response.data?.authUrl;
  if (!authUrl) return 'Google returned no authorisation URL. Please try again.';
  rememberGoogleIntent({ ...intent, state: response.data?.state || '' });
  window.location.href = authUrl;
  return '';
}

export function useGoogleCallback(redirect: (target: string) => void) {
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const settled = useRef<{ outcome: GoogleOutcome } | null>(null);
  const readParams = useCallback(() => {
    const search = window.location.search;
    window.history.replaceState(null, '', `${window.location.pathname}${stripAuthCode(search)}`);
    return resolveGoogleOutcome(search, takeGoogleIntent(), Boolean(getAuthToken()));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let active = true;
    if (!settled.current) settled.current = { outcome: readParams() };
    const outcome = settled.current.outcome;

    if (outcome.kind === 'idle') {
      setBusy(false);
      setMessage('This page is the Google return address. Open it from a sign-in or connect button.');
      return;
    }
    if (outcome.kind === 'denied') {
      setBusy(false);
      setMessage(GOOGLE_NOTICE_COPY.denied);
      return;
    }
    if (outcome.kind === 'mismatch') {
      setBusy(false);
      setMessage(GOOGLE_NOTICE_COPY.mismatch);
      return;
    }

    const finish = async () => {
      try {
        if (outcome.flow === 'login') {
          const response = await oauthApi.handleGoogleCallback(outcome.code);
          setAuthToken(response.data.token, true);
          if (active) redirect(response.data.isNewUser ? '/onboarding' : '/dashboard');
          return;
        }
        await oauthApi.connectGoogle(outcome.code);
        if (active) redirect(withGoogleNotice(outcome.returnTo, 'connected'));
      } catch (error) {
        if (!active) return;
        setBusy(false);
        setMessage(outcome.flow === 'login' ? loginFailureMessage(error) : connectFailureMessage(error));
      }
    };

    void finish();
    return () => {
      active = false;
    };
  }, [redirect, readParams]);

  return { busy, message };
}
