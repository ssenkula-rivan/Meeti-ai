'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { oauthApi, getAuthToken, setAuthToken, type GoogleScopes } from './api';

export type GoogleFlow = 'login' | 'connect';
export type GoogleNotice =
  | 'connected'
  | 'cancelled'
  | 'blocked'
  | 'rejected'
  | 'unavailable'
  | 'mismatch'
  | 'expired'
  | 'email_unverified'
  | 'failed'
  | '';
export type GoogleFailure = Exclude<GoogleNotice, ''>;
export type GoogleOutcome =
  | { kind: 'exchange'; code: string; state: string; flow: GoogleFlow; returnTo: string; scopes: GoogleScopes }
  | { kind: 'refused'; notice: GoogleFailure; flow: GoogleFlow; returnTo: string; scopes: GoogleScopes }
  | { kind: 'idle' };

export interface GoogleIntent {
  flow: GoogleFlow;
  state: string;
  returnTo: string;
  scopes?: GoogleScopes;
}

export interface GoogleRetry {
  notice: GoogleFailure;
  flow: GoogleFlow;
  returnTo: string;
  scopes: GoogleScopes;
}

const INTENT_KEY = 'google_oauth_intent';
const NOTICES: GoogleNotice[] = [
  'connected',
  'cancelled',
  'blocked',
  'rejected',
  'unavailable',
  'mismatch',
  'expired',
  'email_unverified',
  'failed',
];
const SCOPE_SINGLE: GoogleScopes[] = ['basic', 'calendar', 'drive', 'gmail', 'full'];
const SCOPE_CAPABILITIES = ['calendar', 'drive', 'gmail'];

export function isScopeTier(value: unknown): value is GoogleScopes {
  if (typeof value !== 'string' || !value || value.length > 32) return false;
  if (SCOPE_SINGLE.includes(value as GoogleScopes)) return true;
  const parts = value.split(',');
  if (parts.length < 2 || parts.length > SCOPE_CAPABILITIES.length) return false;
  if (!parts.every((part) => SCOPE_CAPABILITIES.includes(part))) return false;
  return new Set(parts).size === parts.length;
}

export const GOOGLE_NOTICE_COPY: Record<GoogleFailure, string> = {
  connected: 'Google account connected.',
  cancelled:
    'Google did not approve this sign-in. Try again, or continue with email.',
  blocked:
    'Google is not letting accounts sign in yet because the Meeti Google app is still unpublished. Continue with email for now; Google sign-in opens up as soon as it is published.',
  rejected:
    'Google rejected this app as an unauthorised client, so no account can sign in with it yet. Continue with email while that is fixed.',
  unavailable: 'Google had an error answering this request. Wait a moment and try again, or use email.',
  mismatch: 'The Google response did not match this browser, so it was rejected. Try again.',
  expired: 'That Google sign-in link had expired or was already used by the time it reached us. Try Google again for a fresh one.',
  email_unverified:
    'Google says this email address is not verified on its side, so Meeti cannot sign you in with it. Use another Google account, or continue with email.',
  failed: 'Google did not finish. Try again, or pick up where you left off with email.',
};

const BLOCKED_HINTS = /test user|testing mode|not allowed|isn.?t allowed|hasn.?t been verified|not verified|unverified|api access deactivated/;
const CANCELLED_HINTS = /denied access|user denied|cancelled|canceled/;
const REJECTED_CODES = [
  'unauthorized_client',
  'unverified_client',
  'invalid_client',
  'redirect_uri_mismatch',
  'origin_mismatch',
  'configuration_invalid',
  'invalid_scope',
  'unsupported_response_type',
];
const UNAVAILABLE_CODES = [
  'server_error',
  'temporarily_unavailable',
  'interaction_required',
  'login_required',
  'account_selection_required',
  'unknown',
];

export function classifyGoogleError(error: string, description = ''): GoogleFailure {
  const code = error.trim().toLowerCase();
  const text = description.toLowerCase();
  if (code === 'access_denied' || code === 'consent_required') {
    if (BLOCKED_HINTS.test(text)) return 'blocked';
    if (CANCELLED_HINTS.test(text)) return 'cancelled';
    return 'cancelled';
  }
  if (REJECTED_CODES.includes(code)) return 'rejected';
  if (UNAVAILABLE_CODES.includes(code)) return 'unavailable';
  return 'failed';
}

export function isSafeReturnPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('://') && !path.includes('\\');
}

export function serializeGoogleIntent(intent: GoogleIntent): string {
  const scopes = intent.scopes && isScopeTier(intent.scopes) ? intent.scopes : undefined;
  return JSON.stringify({
    flow: intent.flow,
    state: intent.state,
    returnTo: isSafeReturnPath(intent.returnTo) ? intent.returnTo : '/',
    ...(scopes ? { scopes } : {}),
  });
}

export function parseGoogleIntent(raw: string | null): GoogleIntent | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GoogleIntent>;
    if (parsed?.flow !== 'login' && parsed?.flow !== 'connect') return null;
    if (typeof parsed.state !== 'string') return null;
    if (typeof parsed.returnTo !== 'string' || !isSafeReturnPath(parsed.returnTo)) return null;
    const scopes = isScopeTier(parsed.scopes) ? (parsed.scopes as GoogleScopes) : undefined;
    return { flow: parsed.flow, state: parsed.state, returnTo: parsed.returnTo, ...(scopes ? { scopes } : {}) };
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
  intent: GoogleIntent | null
): GoogleOutcome {
  const params = new URLSearchParams(search);
  const flow: GoogleFlow = intent?.flow === 'connect' ? 'connect' : 'login';
  const returnTo = intent?.returnTo || '/';
  const scopes = isScopeTier(intent?.scopes) ? (intent?.scopes as GoogleScopes) : 'basic';
  const error = params.get('error');
  if (error) {
    return {
      kind: 'refused',
      notice: classifyGoogleError(error, params.get('error_description') || ''),
      flow,
      returnTo,
      scopes,
    };
  }
  const code = params.get('code') || '';
  if (!code) return { kind: 'idle' };
  if (!intent || !intent.state) return { kind: 'refused', notice: 'mismatch', flow, returnTo, scopes };
  if (params.get('state') !== intent.state) return { kind: 'refused', notice: 'mismatch', flow, returnTo, scopes };
  return {
    kind: 'exchange',
    code,
    state: intent.state,
    flow: intent.flow,
    returnTo: intent.returnTo,
    scopes,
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

export function exchangeFailureNotice(error: unknown): GoogleFailure {
  const status = (error as { response?: { status?: number } })?.response?.status;
  if (status === 403) return 'email_unverified';
  if (status === 429) return 'unavailable';
  if (status === 400) return 'expired';
  return 'failed';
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
  const response = await oauthApi.getGoogleUrl(scopes, intent.flow);
  const authUrl: string | undefined = response.data?.authUrl;
  if (!authUrl) return 'Google returned no authorisation URL. Please try again.';
  rememberGoogleIntent({ ...intent, scopes, state: response.data?.state || '' });
  window.location.href = authUrl;
  return '';
}

export function googleFallback(retry: GoogleRetry, signedIn: boolean): { href: string; label: string } {
  if (retry.flow === 'connect') {
    return { href: withGoogleNotice(retry.returnTo, retry.notice), label: 'Go back' };
  }
  if (signedIn) return { href: '/dashboard', label: 'Go to dashboard' };
  return { href: withGoogleNotice('/login', retry.notice), label: 'Continue with email' };
}

export function useGoogleCallback(redirect: (target: string) => void) {
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [retry, setRetry] = useState<GoogleRetry | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const settled = useRef<{ outcome: GoogleOutcome } | null>(null);
  const readParams = useCallback(() => {
    const search = window.location.search;
    window.history.replaceState(null, '', `${window.location.pathname}${stripAuthCode(search)}`);
    return resolveGoogleOutcome(search, takeGoogleIntent());
  }, []);

  const refuse = useCallback((next: GoogleRetry, text: string) => {
    setBusy(false);
    setMessage(text);
    setRetry(next);
    setSignedIn(Boolean(getAuthToken()));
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
    if (outcome.kind === 'refused') {
      refuse(
        { notice: outcome.notice, flow: outcome.flow, returnTo: outcome.returnTo, scopes: outcome.scopes },
        GOOGLE_NOTICE_COPY[outcome.notice]
      );
      return;
    }

    const finish = async () => {
      const context: Omit<GoogleRetry, 'notice'> = {
        flow: outcome.flow,
        returnTo: outcome.returnTo,
        scopes: outcome.scopes,
      };
      try {
        if (outcome.flow === 'login') {
          const response = await oauthApi.handleGoogleCallback(outcome.code, outcome.state);
          setAuthToken(response.data.token, true);
          if (active) redirect(response.data.isNewUser ? '/onboarding' : '/dashboard');
          return;
        }
        await oauthApi.connectGoogle(outcome.code, outcome.state);
        if (active) redirect(withGoogleNotice(outcome.returnTo, 'connected'));
      } catch (error) {
        if (!active) return;
        refuse(
          { ...context, notice: exchangeFailureNotice(error) },
          outcome.flow === 'login' ? loginFailureMessage(error) : connectFailureMessage(error)
        );
      }
    };

    void finish();
    return () => {
      active = false;
    };
  }, [redirect, readParams, refuse]);

  const tryAgain = useCallback(async () => {
    if (!retry) return;
    setBusy(true);
    setMessage('');
    try {
      const text = await beginGoogleRedirect(retry.scopes, {
        flow: retry.flow,
        returnTo: retry.returnTo,
      });
      if (text) {
        setBusy(false);
        setMessage(text);
      }
    } catch (error) {
      setBusy(false);
      setMessage(retry.flow === 'login' ? loginFailureMessage(error) : connectFailureMessage(error));
    }
  }, [retry]);

  const fallback = retry ? googleFallback(retry, signedIn) : null;

  return { busy, message, canRetry: Boolean(retry), tryAgain, signedIn, fallback };
}
