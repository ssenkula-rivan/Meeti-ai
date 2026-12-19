import { describe, it, expect } from 'vitest';
import { LANGUAGES as API_LANGUAGES, recorderLanguages as apiRecorderLanguages } from '../../api/src/services/languages';
import {
  LANGUAGES,
  SUPPORTED_LANGUAGES,
  RECORDER_LANGUAGES,
  OUTPUT_LANGUAGES,
  TRANSLATION_LANGUAGES,
  AUTO_DETECT,
  getLanguage,
  isSupported,
  needsBetaBadge,
  normalizeLanguageCode,
  languageLabel,
  sttSelectable,
  suggestTranslationLanguage,
  withSelected,
} from './languages';

describe('language support config', () => {
  it('supports auto-detect and known codes, rejects unknown', () => {
    expect(isSupported(AUTO_DETECT)).toBe(true);
    expect(isSupported('en')).toBe(true);
    expect(isSupported('xx')).toBe(false);
  });

  it('every entry has a valid status, a fallback, and a code that fits the DB column', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      expect(['stable', 'beta', 'unsupported']).toContain(lang.status);
      expect(lang.fallback.length).toBeGreaterThan(0);
      expect(lang.code.length).toBeLessThanOrEqual(10);
    }
  });

  it('nothing is marked stable yet (promotion requires real-audio validation)', () => {
    const stable = SUPPORTED_LANGUAGES.filter((l) => l.status === 'stable');
    expect(stable).toEqual([]);
  });

  it('flags beta languages for a badge', () => {
    const en = getLanguage('en');
    expect(en).toBeDefined();
    expect(needsBetaBadge(en!)).toBe(true);
  });
});

describe('language name and code normalization', () => {
  it('maps names, labels and locale variants onto codes', () => {
    expect(normalizeLanguageCode('swahili')).toBe('sw');
    expect(normalizeLanguageCode('Kiswahili')).toBe('sw');
    expect(normalizeLanguageCode('LUGANDA')).toBe('lg');
    expect(normalizeLanguageCode('en-GB')).toBe('en');
    expect(normalizeLanguageCode('dholuo')).toBe('luo');
    expect(normalizeLanguageCode('oluganda')).toBe('lg');
    expect(normalizeLanguageCode('Runyankore')).toBe('nyn');
    expect(normalizeLanguageCode('Achi')).toBe('ach');
    expect(normalizeLanguageCode(AUTO_DETECT)).toBe(AUTO_DETECT);
  });

  it('rejects unknown, empty and non-string values instead of passing them on', () => {
    expect(normalizeLanguageCode('Klingon')).toBeUndefined();
    expect(normalizeLanguageCode('  ')).toBeUndefined();
    expect(normalizeLanguageCode(null)).toBeUndefined();
    expect(normalizeLanguageCode(42 as unknown as string)).toBeUndefined();
    expect(isSupported('xx')).toBe(false);
  });

  it('labels known codes and shows stored codes it does not recognise', () => {
    expect(languageLabel('sw')).toBe('Swahili');
    expect(languageLabel('Swahili')).toBe('Swahili');
    expect(languageLabel('auto')).toBe('Auto-detect');
    expect(languageLabel(undefined)).toBe('Auto-detect');
    expect(languageLabel('')).toBe('Auto-detect');
    expect(languageLabel('xx')).toBe('xx');
    expect(languageLabel('', 'Not set')).toBe('Not set');
  });
});

describe('derived option lists', () => {
  it('every list is a subset of the capability table', () => {
    const codes = new Set(LANGUAGES.map((lang) => lang.code));
    for (const list of [SUPPORTED_LANGUAGES, RECORDER_LANGUAGES, OUTPUT_LANGUAGES, TRANSLATION_LANGUAGES]) {
      for (const lang of list) expect(codes.has(lang.code)).toBe(true);
    }
  });

  it('has no duplicate codes anywhere in the table', () => {
    const codes = LANGUAGES.map((lang) => lang.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('offers auto-detect plus every local language in the recorder', () => {
    expect(RECORDER_LANGUAGES.map((lang) => lang.code)).toEqual([
      AUTO_DETECT, 'en', 'sw', 'lg', 'nyn', 'cgg', 'teo', 'luo', 'ach',
    ]);
  });

  it('only offers notes languages that are concrete (never auto-detect)', () => {
    expect(OUTPUT_LANGUAGES.some((lang) => lang.code === AUTO_DETECT)).toBe(false);
    expect(TRANSLATION_LANGUAGES.some((lang) => lang.code === AUTO_DETECT)).toBe(false);
  });

  it('can always translate back into English', () => {
    expect(TRANSLATION_LANGUAGES.map((lang) => lang.code)).toContain('en');
  });
});

describe('speech-to-text capability', () => {
  it('marks which languages the provider can actually select', () => {
    expect(sttSelectable('sw')).toBe(true);
    expect(sttSelectable('Swahili')).toBe(true);
    expect(sttSelectable('lg')).toBe(false);
    expect(sttSelectable('nyn')).toBe(false);
    expect(sttSelectable(AUTO_DETECT)).toBe(false);
    expect(sttSelectable('xx')).toBe(false);
    expect(sttSelectable(undefined)).toBe(false);
  });

  it('never asks the provider to select a language it rejects', () => {
    for (const lang of RECORDER_LANGUAGES) {
      if (lang.stt || lang.code === AUTO_DETECT) continue;
      expect(lang.note).toBeTruthy();
    }
  });
});

describe('suggestTranslationLanguage', () => {
  it('suggests a language different from the notes language', () => {
    expect(suggestTranslationLanguage('en')).toBe('sw');
    expect(suggestTranslationLanguage('sw')).toBe('en');
  });

  it('falls back safely for missing or untranslatable values', () => {
    expect(suggestTranslationLanguage(undefined)).toBe('sw');
    expect(suggestTranslationLanguage('auto')).toBe('sw');
    expect(suggestTranslationLanguage('Klingon')).toBe('sw');
    expect(TRANSLATION_LANGUAGES.map((lang) => lang.code)).toContain(suggestTranslationLanguage('de'));
  });
});

describe('withSelected', () => {
  it('leaves the list untouched when the value is already offered', () => {
    expect(withSelected(OUTPUT_LANGUAGES, 'sw')).toBe(OUTPUT_LANGUAGES);
    expect(withSelected(OUTPUT_LANGUAGES, 'lg')).toBe(OUTPUT_LANGUAGES);
  });

  it('appends a stored language the picker does not advertise', () => {
    const options = withSelected(OUTPUT_LANGUAGES, 'ar');
    expect(options.map((lang) => lang.code)).toEqual([...OUTPUT_LANGUAGES.map((lang) => lang.code), 'ar']);
    expect(options[options.length - 1].label).toBe('Arabic');
  });

  it('normalizes the stored value before comparing', () => {
    expect(withSelected(OUTPUT_LANGUAGES, 'Kiswahili')).toBe(OUTPUT_LANGUAGES);
    expect(withSelected(OUTPUT_LANGUAGES, 'DE').map((lang) => lang.code)).toContain('de');
  });

  it('ignores auto-detect, junk and empty values', () => {
    expect(withSelected(OUTPUT_LANGUAGES, AUTO_DETECT)).toBe(OUTPUT_LANGUAGES);
    expect(withSelected(OUTPUT_LANGUAGES, 'Klingon')).toBe(OUTPUT_LANGUAGES);
    expect(withSelected(OUTPUT_LANGUAGES, undefined)).toBe(OUTPUT_LANGUAGES);
    expect(withSelected(OUTPUT_LANGUAGES, '')).toBe(OUTPUT_LANGUAGES);
  });

  it('never mutates the shared list', () => {
    const before = OUTPUT_LANGUAGES.length;
    withSelected(OUTPUT_LANGUAGES, 'pt');
    expect(OUTPUT_LANGUAGES).toHaveLength(before);
  });
});

describe('parity with the API language registry', () => {
  it('can label every language the API is willing to store', () => {
    const webCodes = new Set(LANGUAGES.map((lang) => lang.code));
    for (const entry of API_LANGUAGES) expect(webCodes.has(entry.code)).toBe(true);
  });

  it('offers the same spoken languages the recorder accepts server-side', () => {
    expect(RECORDER_LANGUAGES.filter((lang) => lang.code !== AUTO_DETECT).map((lang) => lang.code))
      .toEqual(apiRecorderLanguages().map((lang) => lang.code));
  });

  it('agrees with the API on which languages can be transcribed', () => {
    for (const entry of API_LANGUAGES) {
      expect(sttSelectable(entry.code)).toBe(entry.stt);
    }
  });
});
