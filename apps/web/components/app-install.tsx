'use client';

import { useEffect, useRef, useState } from 'react';
import { LogoMark } from '@/components/logo';

const DISMISS_KEY = 'meeti-install-dismissed-at';
const INSTALLED_KEY = 'meeti-app-installed';
const DISMISS_COOLDOWN_MS = 1000 * 60 * 60 * 24 * 14;

type PromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

declare global {
  interface Window {
    __meetiBip?: PromptEvent | null;
  }
}

function matches(query: string) {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

function isStandalone() {
  return (
    matches('(display-mode: standalone)') ||
    matches('(display-mode: window-controls-overlay)') ||
    matches('(display-mode: minimal-ui)') ||
    (typeof navigator !== 'undefined' && (navigator as unknown as { standalone?: boolean }).standalone === true)
  );
}

function isHandset() {
  return matches('(max-width: 820px)') || matches('(pointer: coarse)');
}

function isIOS() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const touchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1);
}

function storeGet(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storeSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    return null;
  }
}

function storeRemove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    return null;
  }
}

function readDismissedAt() {
  return Number(storeGet(DISMISS_KEY) || 0) || 0;
}

function isAndroid() {
  return /Android/i.test(typeof navigator !== 'undefined' ? navigator.userAgent : '');
}

type View = { kind: 'prompt' } | { kind: 'instructions'; ios: boolean } | null;

export function AppInstallPrompt() {
  const [view, setView] = useState<View>(null);
  const promptRef = useRef<PromptEvent | null>(null);

  useEffect(() => {
    if (isStandalone()) return;
    if (!isHandset()) return;
    if (storeGet(INSTALLED_KEY)) return;
    const dismissedAt = readDismissedAt();
    if (dismissedAt && Date.now() - dismissedAt < DISMISS_COOLDOWN_MS) return;

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const onPrompt = (event: Event) => {
      event.preventDefault();
      promptRef.current = event as PromptEvent;
      if (timer) clearTimeout(timer);
      if (!cancelled) setView({ kind: 'prompt' });
    };

    const ios = isIOS();
    if (window.__meetiBip) {
      promptRef.current = window.__meetiBip;
      setView({ kind: 'prompt' });
    } else if (ios || isAndroid()) {
      timer = setTimeout(() => {
        if (!cancelled && !promptRef.current) setView({ kind: 'instructions', ios });
      }, 1400);
    }

    const onInstalled = () => {
      storeSet(INSTALLED_KEY, String(Date.now()));
      storeRemove(DISMISS_KEY);
      promptRef.current = null;
      setView(null);
    };

    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const dismiss = () => {
    storeSet(DISMISS_KEY, String(Date.now()));
    setView(null);
  };

  const install = async () => {
    const event = promptRef.current;
    if (!event) {
      dismiss();
      return;
    }
    try {
      await event.prompt();
      const choice = await event.userChoice;
      promptRef.current = null;
      window.__meetiBip = null;
      if (choice?.outcome === 'dismissed') dismiss();
      else setView(null);
    } catch {
      promptRef.current = null;
      window.__meetiBip = null;
      dismiss();
    }
  };

  if (!view) return null;

  const ios = view.kind === 'instructions' && view.ios;
  const title = view.kind === 'prompt' ? 'Install the Meeti app' : ios ? 'Add Meeti to your Home Screen' : 'Install Meeti from Chrome';
  const body =
    view.kind === 'prompt'
      ? 'Keep Meeti one tap away: recordings, transcripts and action items open full screen, no browser bar.'
      : ios
        ? 'Meeti runs as an app on your phone. In Safari tap the Share button, then “Add to Home Screen”.'
        : 'Meeti runs as an app on your phone. Open Chrome’s menu, then “Install app” or “Add to Home screen”.';

  return (
    <div
      role="status"
      aria-live="polite"
      className="meeti-install-sheet fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 rounded-2xl border border-border bg-card p-4 shadow-panel sm:left-auto sm:right-6 sm:w-[22rem]"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss install suggestion"
        className="absolute right-3 top-3 inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-surface-soft hover:text-foreground"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>

      <div className="flex items-start gap-3 pr-6">
        <LogoMark className="h-11 w-11" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{body}</p>
        </div>
      </div>

      {view.kind === 'prompt' ? (
        <div className="mt-3.5 flex items-center gap-2">
          <button
            type="button"
            onClick={install}
            className="flex-1 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:opacity-95"
          >
            Install app
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-muted-foreground transition hover:text-foreground"
          >
            Not now
          </button>
        </div>
      ) : (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-surface-soft px-3 py-2.5">
          <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            {ios ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-primary">
                <path d="M12 15V4M8.5 7.5 12 4l3.5 3.5" />
                <path d="M6 11H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="shrink-0 text-primary">
                <circle cx="12" cy="5" r="1.7" />
                <circle cx="12" cy="12" r="1.7" />
                <circle cx="12" cy="19" r="1.7" />
              </svg>
            )}
            {ios ? 'Share' : 'Menu'}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-muted-foreground">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
            {ios ? 'Add to Home Screen' : 'Install app'}
          </span>
          <button
            type="button"
            onClick={dismiss}
            className="shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted-foreground transition hover:text-foreground"
          >
            Got it
          </button>
        </div>
      )}
    </div>
  );
}
