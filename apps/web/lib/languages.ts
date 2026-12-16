
export type LanguageStatus = 'beta' | 'stable' | 'unsupported';

export interface LanguageSupport {
  code: string;
  label: string;
  status: LanguageStatus;
  fallback: string;
  note?: string;
}

export const AUTO_DETECT = 'auto';

export const SUPPORTED_LANGUAGES: LanguageSupport[] = [
  { code: 'en', label: 'English', status: 'beta', fallback: 'auto', note: 'Most reliable; pending real-audio validation before promotion to stable.' },
  { code: 'sw', label: 'Swahili', status: 'beta', fallback: 'en' },
  { code: 'lg', label: 'Luganda', status: 'beta', fallback: 'en' },
  { code: 'fr', label: 'French', status: 'beta', fallback: 'en' },
  { code: 'es', label: 'Spanish', status: 'beta', fallback: 'en' },
];

export function getLanguage(code: string): LanguageSupport | undefined {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code);
}

export function isSupported(code: string): boolean {
  return code === AUTO_DETECT || !!getLanguage(code);
}

export function needsBetaBadge(lang: LanguageSupport): boolean {
  return lang.status === 'beta';
}
