import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_INTERFACE_LANGUAGE, LANGUAGE_STORAGE_KEY, resolveDocumentLanguage } from './document-language';

describe('resolveDocumentLanguage', () => {
  it('normalizes names, labels and locale variants', () => {
    expect(resolveDocumentLanguage('Swahili')).toBe('sw');
    expect(resolveDocumentLanguage('en-GB')).toBe('en');
    expect(resolveDocumentLanguage('OLUGANDA')).toBe('lg');
    expect(resolveDocumentLanguage('runyankore')).toBe('nyn');
  });

  it('falls back to english for auto, unknown or empty values', () => {
    expect(resolveDocumentLanguage('auto')).toBe(DEFAULT_INTERFACE_LANGUAGE);
    expect(resolveDocumentLanguage('Klingon')).toBe(DEFAULT_INTERFACE_LANGUAGE);
    expect(resolveDocumentLanguage(undefined)).toBe(DEFAULT_INTERFACE_LANGUAGE);
    expect(resolveDocumentLanguage('')).toBe(DEFAULT_INTERFACE_LANGUAGE);
  });

  it('uses the key the boot script reads', () => {
    expect(LANGUAGE_STORAGE_KEY).toBe('meeti-language');
  });
});

describe('document language store', () => {
  let storage: Map<string, string>;

  beforeEach(() => {
    storage = new Map();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (key: string) => (storage.has(key) ? storage.get(key)! : null),
          setItem: (key: string, value: string) => {
            storage.set(key, String(value));
          },
          removeItem: (key: string) => {
            storage.delete(key);
          },
        },
      },
    });
    vi.resetModules();
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  const load = () => import('./document-language');

  it('adopts the persisted language on first read', async () => {
    storage.set(LANGUAGE_STORAGE_KEY, 'swahili');
    const mod = await load();
    expect(mod.getDocumentLanguage()).toBe('sw');
  });

  it('ignores a corrupted persisted value', async () => {
    storage.set(LANGUAGE_STORAGE_KEY, 'Klingon');
    const mod = await load();
    expect(mod.getDocumentLanguage()).toBe(DEFAULT_INTERFACE_LANGUAGE);
  });

  it('persists a new language and notifies subscribers once', async () => {
    const mod = await load();
    const seen: string[] = [];
    const unsubscribe = mod.subscribeDocumentLanguage(() => seen.push(mod.getDocumentLanguage()));
    expect(mod.setDocumentLanguage('Luganda')).toBe('lg');
    expect(seen).toEqual(['lg']);
    expect(storage.get(LANGUAGE_STORAGE_KEY)).toBe('lg');
    expect(mod.setDocumentLanguage('lg')).toBe('lg');
    expect(seen).toEqual(['lg']);
    unsubscribe();
    mod.setDocumentLanguage('sw');
    expect(seen).toEqual(['lg']);
    expect(storage.get(LANGUAGE_STORAGE_KEY)).toBe('sw');
  });

  it('leaves the persisted language untouched when nothing is configured', async () => {
    storage.set(LANGUAGE_STORAGE_KEY, 'lg');
    const mod = await load();
    expect(mod.setDocumentLanguage('')).toBe('lg');
    expect(mod.setDocumentLanguage(null)).toBe('lg');
    expect(storage.get(LANGUAGE_STORAGE_KEY)).toBe('lg');
  });

  it('clears the persisted language when the account is gone', async () => {
    storage.set(LANGUAGE_STORAGE_KEY, 'lg');
    const mod = await load();
    const seen: string[] = [];
    mod.subscribeDocumentLanguage(() => seen.push(mod.getDocumentLanguage()));
    expect(mod.resetDocumentLanguage()).toBe(DEFAULT_INTERFACE_LANGUAGE);
    expect(storage.has(LANGUAGE_STORAGE_KEY)).toBe(false);
    expect(seen).toEqual([DEFAULT_INTERFACE_LANGUAGE]);
    expect(mod.resetDocumentLanguage()).toBe(DEFAULT_INTERFACE_LANGUAGE);
    expect(seen).toEqual([DEFAULT_INTERFACE_LANGUAGE]);
  });

  it('reports english on the server so hydration has a stable snapshot', async () => {
    delete (globalThis as { window?: unknown }).window;
    const mod = await load();
    expect(mod.getServerDocumentLanguage()).toBe(DEFAULT_INTERFACE_LANGUAGE);
    expect(mod.getDocumentLanguage()).toBe(DEFAULT_INTERFACE_LANGUAGE);
  });
});
