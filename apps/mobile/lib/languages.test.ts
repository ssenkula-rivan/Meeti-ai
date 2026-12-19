import { describe, it, expect } from 'vitest';
import {
  LANGUAGES,
  NOTES_LANGUAGES,
  TRANSLATION_LANGUAGES,
  languageLabel,
  normalizeCode,
  suggestTranslationLanguage,
  withStored,
} from './languages';
import {
  LANGUAGES as WEB_LANGUAGES,
  OUTPUT_LANGUAGES,
  TRANSLATION_LANGUAGES as WEB_TRANSLATION_LANGUAGES,
  suggestTranslationLanguage as webSuggestTranslationLanguage,
} from '../../web/lib/languages';

const codes = (list: Array<{ code: string }>) => list.map((entry) => entry.code);

describe('mobile language registry', () => {
  it('knows exactly the languages the web registry knows', () => {
    const webCodes = codes(WEB_LANGUAGES).filter((code) => code !== 'auto');
    expect(codes(LANGUAGES).slice().sort()).toEqual(webCodes.slice().sort());
  });

  it('has no duplicate codes', () => {
    expect(new Set(codes(LANGUAGES)).size).toBe(LANGUAGES.length);
  });

  it('offers the same notes languages as the web', () => {
    expect(codes(NOTES_LANGUAGES)).toEqual(codes(OUTPUT_LANGUAGES));
  });

  it('offers the same translation targets as the web', () => {
    expect(codes(TRANSLATION_LANGUAGES)).toEqual(codes(WEB_TRANSLATION_LANGUAGES));
  });

  it('labels known codes and normalizes case, never inventing a code', () => {
    expect(languageLabel('sw')).toBe('Swahili');
    expect(languageLabel('LG')).toBe('Luganda');
    expect(languageLabel('xx')).toBe('xx');
    expect(normalizeCode('sw')).toBe('sw');
    expect(normalizeCode('auto')).toBe('');
    expect(normalizeCode('Klingon')).toBe('');
    expect(normalizeCode(undefined)).toBe('');
  });
});

describe('withStored', () => {
  it('keeps the list when the saved language is already offered', () => {
    expect(withStored(NOTES_LANGUAGES, 'lg')).toBe(NOTES_LANGUAGES);
  });

  it('adds a saved language the picker does not advertise, with its label', () => {
    const options = withStored(NOTES_LANGUAGES, 'ar');
    expect(codes(options)).toEqual([...codes(NOTES_LANGUAGES), 'ar']);
    expect(options[options.length - 1].label).toBe('Arabic');
  });

  it('ignores auto-detect and unknown values', () => {
    expect(withStored(NOTES_LANGUAGES, 'auto')).toBe(NOTES_LANGUAGES);
    expect(withStored(NOTES_LANGUAGES, 'Klingon')).toBe(NOTES_LANGUAGES);
    expect(withStored(NOTES_LANGUAGES, undefined)).toBe(NOTES_LANGUAGES);
  });

  it('never mutates the shared list', () => {
    const before = TRANSLATION_LANGUAGES.length;
    withStored(TRANSLATION_LANGUAGES, 'pt');
    expect(TRANSLATION_LANGUAGES).toHaveLength(before);
  });
});

describe('suggestTranslationLanguage', () => {
  it('agrees with the web for every known language', () => {
    for (const entry of LANGUAGES) {
      expect(suggestTranslationLanguage(entry.code)).toBe(webSuggestTranslationLanguage(entry.code));
    }
  });

  it('always suggests something translatable and different from the notes', () => {
    expect(suggestTranslationLanguage('sw')).toBe('en');
    expect(codes(TRANSLATION_LANGUAGES)).toContain(suggestTranslationLanguage(undefined));
    expect(suggestTranslationLanguage('sw')).not.toBe('sw');
  });
});
