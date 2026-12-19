export type LanguageStatus = 'stable' | 'beta' | 'unsupported';

export interface LanguageDefinition {
  code: string;
  label: string;
  name: string;
  status: LanguageStatus;
  recorder: boolean;
  stt: boolean;
  note?: string;
}

export const AUTO_DETECT = 'auto';

export const LANGUAGES: LanguageDefinition[] = [
  { code: 'en', label: 'English', name: 'English', status: 'beta', recorder: true, stt: true },
  { code: 'sw', label: 'Swahili', name: 'Swahili', status: 'beta', recorder: true, stt: true },
  { code: 'lg', label: 'Luganda', name: 'Luganda', status: 'beta', recorder: true, stt: false, note: 'Transcribes with auto-detect; not selectable at the speech-to-text provider.' },
  { code: 'nyn', label: 'Runyankole', name: 'Runyankole', status: 'beta', recorder: true, stt: false, note: 'Transcribes with auto-detect; not selectable at the speech-to-text provider.' },
  { code: 'cgg', label: 'Rukiga', name: 'Rukiga', status: 'beta', recorder: true, stt: false, note: 'Transcribes with auto-detect; not selectable at the speech-to-text provider.' },
  { code: 'teo', label: 'Ateso', name: 'Ateso', status: 'beta', recorder: true, stt: false, note: 'Transcribes with auto-detect; not selectable at the speech-to-text provider.' },
  { code: 'luo', label: 'Luo', name: 'Dholuo', status: 'beta', recorder: true, stt: false, note: 'Transcribes with auto-detect; not selectable at the speech-to-text provider.' },
  { code: 'ach', label: 'Acholi', name: 'Acholi', status: 'beta', recorder: true, stt: false, note: 'Transcribes with auto-detect; not selectable at the speech-to-text provider.' },
  { code: 'fr', label: 'French', name: 'French', status: 'beta', recorder: false, stt: true },
  { code: 'es', label: 'Spanish', name: 'Spanish', status: 'beta', recorder: false, stt: true },
  { code: 'de', label: 'German', name: 'German', status: 'beta', recorder: false, stt: true },
  { code: 'ar', label: 'Arabic', name: 'Arabic', status: 'beta', recorder: false, stt: true },
  { code: 'pt', label: 'Portuguese', name: 'Portuguese', status: 'beta', recorder: false, stt: true },
];

const BY_CODE = new Map(LANGUAGES.map((entry) => [entry.code, entry]));

const ALIAS_KEYS = ['-', '_', ' ', '.', "'"];

function foldKey(value: string): string {
  let key = value.toLowerCase().trim();
  for (const char of ALIAS_KEYS) key = key.split(char).join('');
  return key;
}

const ALIASES = new Map<string, string>();
for (const entry of LANGUAGES) {
  ALIASES.set(foldKey(entry.code), entry.code);
  ALIASES.set(foldKey(entry.label), entry.code);
  ALIASES.set(foldKey(entry.name), entry.code);
}
for (const [alias, code] of [
  ['eng', 'en'], ['english', 'en'],
  ['kiswahili', 'sw'], ['swahili', 'sw'],
  ['luganda', 'lg'], ['ganda', 'lg'], ['oluganda', 'lg'],
  ['nyankole', 'nyn'], ['runyankore', 'nyn'], ['nyankore', 'nyn'],
  ['iga', 'cgg'], ['rukiga', 'cgg'], ['kiga', 'cgg'],
  ['ateso', 'teo'], ['nyangtonya', 'teo'], ['teo', 'teo'],
  ['dholuo', 'luo'], ['luo', 'luo'],
  ['achi', 'ach'], ['acoli', 'ach'], ['acholi', 'ach'],
  ['francais', 'fr'], ['french', 'fr'], ['fra', 'fr'],
  ['espanol', 'es'], ['spanish', 'es'], ['castellano', 'es'], ['spa', 'es'],
  ['deutsch', 'de'], ['german', 'de'], ['deu', 'de'],
  ['arabic', 'ar'], ['العربية', 'ar'], ['ara', 'ar'],
  ['portugues', 'pt'], ['portuguese', 'pt'], ['por', 'pt'],
] as Array<[string, string]>) {
  ALIASES.set(foldKey(alias), code);
}

export function getLanguage(code?: string | null): LanguageDefinition | undefined {
  if (!code) return undefined;
  return BY_CODE.get(normalizeLanguageCode(code) || '');
}

export function normalizeLanguageCode(input?: string | null): string | undefined {
  if (typeof input !== 'string') return undefined;
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  if (trimmed.toLowerCase() === AUTO_DETECT) return AUTO_DETECT;
  const direct = BY_CODE.get(trimmed.toLowerCase());
  if (direct) return direct.code;
  const primary = trimmed.split(/[-_]/)[0].toLowerCase();
  return ALIASES.get(foldKey(primary)) || ALIASES.get(foldKey(trimmed));
}

export function isSupportedLanguage(input?: string | null): boolean {
  const code = normalizeLanguageCode(input);
  return code === AUTO_DETECT || (!!code && BY_CODE.has(code));
}

export function isNotesLanguage(input?: string | null): boolean {
  const code = normalizeLanguageCode(input);
  return !!code && code !== AUTO_DETECT && BY_CODE.has(code);
}

export function languagePromptName(input?: string | null): string | undefined {
  const entry = getLanguage(input);
  return entry && entry.code !== AUTO_DETECT ? `${entry.name} (${entry.code})` : undefined;
}

export function resolveSttLanguage(input?: string | null): string {
  const code = normalizeLanguageCode(input);
  if (!code || code === AUTO_DETECT) return AUTO_DETECT;
  return BY_CODE.get(code)?.stt ? code : AUTO_DETECT;
}

export function recorderLanguages(): LanguageDefinition[] {
  return LANGUAGES.filter((entry) => entry.recorder);
}

export function notesLanguages(): LanguageDefinition[] {
  return LANGUAGES;
}
