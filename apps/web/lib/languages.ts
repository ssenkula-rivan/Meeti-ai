export type LanguageStatus = 'beta' | 'stable' | 'unsupported';

export interface LanguageSupport {
  code: string;
  label: string;
  name: string;
  status: LanguageStatus;
  fallback: string;
  recorder: boolean;
  stt: boolean;
  note?: string;
}

export const AUTO_DETECT = 'auto';

const AUTO: LanguageSupport = {
  code: AUTO_DETECT,
  label: 'Auto-detect (default)',
  name: 'Auto-detect',
  status: 'stable',
  fallback: AUTO_DETECT,
  recorder: true,
  stt: true,
};

const STT_UNSUPPORTED = 'Transcribes with auto-detect; the speech-to-text provider cannot select this language yet.';

export const LANGUAGES: LanguageSupport[] = [
  AUTO,
  { code: 'en', label: 'English', name: 'English', status: 'beta', fallback: 'auto', recorder: true, stt: true, note: 'Most reliable; pending real-audio validation before promotion to stable.' },
  { code: 'sw', label: 'Swahili', name: 'Swahili', status: 'beta', fallback: 'en', recorder: true, stt: true },
  { code: 'lg', label: 'Luganda', name: 'Luganda', status: 'beta', fallback: 'en', recorder: true, stt: false, note: STT_UNSUPPORTED },
  { code: 'nyn', label: 'Runyankole', name: 'Runyankole', status: 'beta', fallback: 'en', recorder: true, stt: false, note: STT_UNSUPPORTED },
  { code: 'cgg', label: 'Rukiga', name: 'Rukiga', status: 'beta', fallback: 'en', recorder: true, stt: false, note: STT_UNSUPPORTED },
  { code: 'teo', label: 'Ateso', name: 'Ateso', status: 'beta', fallback: 'en', recorder: true, stt: false, note: STT_UNSUPPORTED },
  { code: 'luo', label: 'Luo', name: 'Dholuo', status: 'beta', fallback: 'en', recorder: true, stt: false, note: STT_UNSUPPORTED },
  { code: 'ach', label: 'Acholi', name: 'Acholi', status: 'beta', fallback: 'en', recorder: true, stt: false, note: STT_UNSUPPORTED },
  { code: 'fr', label: 'French', name: 'French', status: 'beta', fallback: 'en', recorder: false, stt: true },
  { code: 'es', label: 'Spanish', name: 'Spanish', status: 'beta', fallback: 'en', recorder: false, stt: true },
  { code: 'de', label: 'German', name: 'German', status: 'beta', fallback: 'en', recorder: false, stt: true },
  { code: 'ar', label: 'Arabic', name: 'Arabic', status: 'beta', fallback: 'en', recorder: false, stt: true },
  { code: 'pt', label: 'Portuguese', name: 'Portuguese', status: 'beta', fallback: 'en', recorder: false, stt: true },
];

export const SUPPORTED_LANGUAGES: LanguageSupport[] = LANGUAGES.filter(
  (lang) => ['en', 'sw', 'lg', 'fr', 'es'].includes(lang.code),
);

export const RECORDER_LANGUAGES: LanguageSupport[] = LANGUAGES.filter((lang) => lang.recorder);

export const OUTPUT_LANGUAGES: LanguageSupport[] = SUPPORTED_LANGUAGES;

export const TRANSLATION_LANGUAGES: LanguageSupport[] = LANGUAGES.filter((lang) =>
  ['en', 'sw', 'lg', 'fr', 'es', 'de', 'ar'].includes(lang.code),
);

const BY_CODE = new Map(LANGUAGES.map((lang) => [lang.code, lang]));

const ALIASES: Record<string, string> = {
  english: 'en',
  eng: 'en',
  kiswahili: 'sw',
  swahili: 'sw',
  luganda: 'lg',
  ganda: 'lg',
  oluganda: 'lg',
  runyankole: 'nyn',
  nyankole: 'nyn',
  runyankore: 'nyn',
  rukiga: 'cgg',
  iga: 'cgg',
  kiga: 'cgg',
  ateso: 'teo',
  nyangtonya: 'teo',
  luo: 'luo',
  dholuo: 'luo',
  acholi: 'ach',
  achi: 'ach',
  french: 'fr',
  francais: 'fr',
  spanish: 'es',
  espanol: 'es',
  german: 'de',
  deutsch: 'de',
  arabic: 'ar',
  ara: 'ar',
  portuguese: 'pt',
  portugues: 'pt',
  por: 'pt',
  fra: 'fr',
  spa: 'es',
  deu: 'de',
};

export function getLanguage(code?: string | null): LanguageSupport | undefined {
  if (!code) return undefined;
  return BY_CODE.get(normalizeLanguageCode(code) || '');
}

export function withSelected(
  options: LanguageSupport[],
  code?: string | null,
): LanguageSupport[] {
  const normalized = normalizeLanguageCode(code);
  if (!normalized || normalized === AUTO_DETECT) return options;
  if (options.some((option) => option.code === normalized)) return options;
  const stored = BY_CODE.get(normalized);
  return stored ? [...options, stored] : options;
}

export function normalizeLanguageCode(input?: string | null): string | undefined {
  if (typeof input !== 'string') return undefined;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === AUTO_DETECT) return AUTO_DETECT;
  if (BY_CODE.has(trimmed)) return trimmed;
  const primary = trimmed.split(/[-_]/)[0];
  if (BY_CODE.has(primary)) return primary;
  const folded = trimmed.replace(/[-_.\s]/g, '');
  if (BY_CODE.has(folded)) return folded;
  const alias = ALIASES[folded] || ALIASES[primary] || ALIASES[trimmed];
  return alias && BY_CODE.has(alias) ? alias : undefined;
}

export function isSupported(code?: string | null): boolean {
  return !!normalizeLanguageCode(code);
}

export function languageLabel(code?: string | null, fallback = 'Auto-detect'): string {
  if (!code) return fallback;
  const normalized = normalizeLanguageCode(code);
  if (!normalized) return code.trim();
  if (normalized === AUTO_DETECT) return 'Auto-detect';
  return BY_CODE.get(normalized)?.label || code.trim();
}

export function needsBetaBadge(lang: LanguageSupport): boolean {
  return lang.status === 'beta';
}

export function sttSelectable(code?: string | null): boolean {
  const lang = getLanguage(code);
  return !!lang && lang.code !== AUTO_DETECT && lang.stt;
}

export function suggestTranslationLanguage(notesLanguage?: string | null): string {
  const normalized = normalizeLanguageCode(notesLanguage);
  const current = normalized && normalized !== AUTO_DETECT ? normalized : 'en';
  const preferred = TRANSLATION_LANGUAGES.find((lang) => lang.code !== current);
  return preferred ? preferred.code : current;
}
