'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { oauthApi } from './api';

export type GoogleExchangeState = 'idle' | 'exchanging' | 'connected' | 'failed';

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

export function connectFailureMessage(error: unknown): string {
  const err = error as { response?: { status?: number; data?: { error?: string } } };
  if (!err?.response) return 'Could not reach the Meeti server, so Google was not connected.';
  if (err.response.status === 401) return 'Your Meeti session has expired. Sign in again to connect Google.';
  if (err.response.status === 500) return 'Google sign-in is not configured on this server yet, so the calendar cannot be connected.';
  return err.response.data?.error || 'Google did not finish connecting the account. Try again.';
}

export function useGoogleCodeExchange(onConnected?: () => void) {
  const [state, setState] = useState<GoogleExchangeState>('idle');
  const [error, setError] = useState('');
  const connectedRef = useRef(onConnected);

  useEffect(() => {
    connectedRef.current = onConnected;
  }, [onConnected]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const code = readAuthCode(window.location.search);
    if (!code) return;
    let active = true;
    setState('exchanging');
    window.history.replaceState(null, '', `${window.location.pathname}${stripAuthCode(window.location.search)}${window.location.hash}`);
    oauthApi
      .connectGoogle(code)
      .then(() => {
        if (!active) return;
        setState('connected');
        connectedRef.current?.();
      })
      .catch((exchangeError) => {
        if (!active) return;
        setState('failed');
        setError(connectFailureMessage(exchangeError));
      });
    return () => {
      active = false;
    };
  }, []);

  const reset = useCallback(() => {
    setState('idle');
    setError('');
  }, []);

  return { state, error, reset };
}
