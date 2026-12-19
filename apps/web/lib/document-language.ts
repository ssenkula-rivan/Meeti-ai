import { AUTO_DETECT, normalizeLanguageCode } from './languages';

export const LANGUAGE_STORAGE_KEY = 'meeti-language';

export const DEFAULT_INTERFACE_LANGUAGE = 'en';

const listeners = new Set<() => void>();

let cached: string | null = null;

export function resolveDocumentLanguage(input?: string | null): string {
  const normalized = normalizeLanguageCode(input);
  return normalized && normalized !== AUTO_DETECT ? normalized : DEFAULT_INTERFACE_LANGUAGE;
}

function readStoredLanguage(): string {
  if (typeof window === 'undefined') return DEFAULT_INTERFACE_LANGUAGE;
  try {
    return resolveDocumentLanguage(window.localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return DEFAULT_INTERFACE_LANGUAGE;
  }
}

export function getDocumentLanguage(): string {
  if (cached === null) cached = readStoredLanguage();
  return cached;
}

export function getServerDocumentLanguage(): string {
  return DEFAULT_INTERFACE_LANGUAGE;
}

export function subscribeDocumentLanguage(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function setDocumentLanguage(input?: string | null): string {
  if (!input) return getDocumentLanguage();
  const next = resolveDocumentLanguage(input);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {}
  }
  const changed = cached !== next;
  cached = next;
  if (changed) {
    listeners.forEach((listener) => listener());
  }
  return next;
}

export function resetDocumentLanguage(): string {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    } catch {}
  }
  const changed = cached !== DEFAULT_INTERFACE_LANGUAGE;
  cached = DEFAULT_INTERFACE_LANGUAGE;
  if (changed) {
    listeners.forEach((listener) => listener());
  }
  return DEFAULT_INTERFACE_LANGUAGE;
}
