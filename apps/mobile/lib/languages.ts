export type LanguageOption = {
  code: string;
  label: string;
  notes: boolean;
  translate: boolean;
};

export const LANGUAGES: LanguageOption[] = [
  { code: 'en', label: 'English', notes: true, translate: true },
  { code: 'sw', label: 'Swahili', notes: true, translate: true },
  { code: 'lg', label: 'Luganda', notes: true, translate: true },
  { code: 'nyn', label: 'Runyankole', notes: false, translate: false },
  { code: 'cgg', label: 'Rukiga', notes: false, translate: false },
  { code: 'teo', label: 'Ateso', notes: false, translate: false },
  { code: 'luo', label: 'Luo', notes: false, translate: false },
  { code: 'ach', label: 'Acholi', notes: false, translate: false },
  { code: 'fr', label: 'French', notes: true, translate: true },
  { code: 'es', label: 'Spanish', notes: true, translate: true },
  { code: 'de', label: 'German', notes: false, translate: true },
  { code: 'ar', label: 'Arabic', notes: false, translate: true },
  { code: 'pt', label: 'Portuguese', notes: false, translate: false },
];

export const NOTES_LANGUAGES: LanguageOption[] = LANGUAGES.filter((lang) => lang.notes);

export const TRANSLATION_LANGUAGES: LanguageOption[] = LANGUAGES.filter((lang) => lang.translate);

export function languageLabel(code?: string | null): string {
  const normalized = typeof code === 'string' ? code.trim().toLowerCase() : '';
  return LANGUAGES.find((lang) => lang.code === normalized)?.label || normalized;
}

export function normalizeCode(code?: string | null): string {
  const normalized = typeof code === 'string' ? code.trim().toLowerCase() : '';
  if (!normalized || normalized === 'auto') return '';
  return LANGUAGES.some((lang) => lang.code === normalized) ? normalized : '';
}

export function suggestTranslationLanguage(notesLanguage?: string | null): string {
  const current = normalizeCode(notesLanguage) || 'en';
  const preferred = TRANSLATION_LANGUAGES.find((lang) => lang.code !== current);
  return preferred ? preferred.code : 'en';
}

export function withStored(
  options: LanguageOption[],
  code?: string | null,
): LanguageOption[] {
  const normalized = normalizeCode(code);
  if (!normalized) return options;
  if (options.some((option) => option.code === normalized)) return options;
  const stored = LANGUAGES.find((lang) => lang.code === normalized);
  return stored ? [...options, stored] : options;
}
