import type { GoogleCapability, GoogleScopes } from './api';

export type { GoogleCapability };

export interface GoogleCapabilityStatus {
  connected?: boolean;
  scopes?: string[];
  canUseDrive?: boolean;
  canUseGmail?: boolean;
  canUseCalendar?: boolean;
}

export interface GoogleTogglePlan {
  action: 'enable' | 'reduce' | 'disconnect';
  scopes: GoogleScopes;
  label: string;
  confirmText: string;
  note: string;
}

export interface CapabilityRow {
  key: GoogleCapability;
  label: string;
  blurb: string;
  manualLabel: string;
  manualHint: string;
  enabled: boolean;
  plan: GoogleTogglePlan;
}

const CAPABILITY_KEYS: GoogleCapability[] = ['drive', 'gmail', 'calendar'];

const FLAGS: Record<GoogleCapability, 'canUseDrive' | 'canUseGmail' | 'canUseCalendar'> = {
  drive: 'canUseDrive',
  gmail: 'canUseGmail',
  calendar: 'canUseCalendar',
};

const META: Record<GoogleCapability, { label: string; blurb: string; manualLabel: string; manualHint: string }> = {
  drive: {
    label: 'Google Drive sync',
    blurb: 'Meeti uploads finished notes to Drive as a document you can share.',
    manualLabel: 'Download DOCX or PDF',
    manualHint: 'Grab the file from any meeting and drop it into Drive yourself. No Google permission needed.',
  },
  gmail: {
    label: 'Gmail follow-ups',
    blurb: 'Meeti sends the recap and action items straight from your Gmail.',
    manualLabel: 'Open recap in your mail app',
    manualHint: 'Meeti writes the recap, your own mail app sends it. Works with any provider.',
  },
  calendar: {
    label: 'Google Calendar attach',
    blurb: 'Meeti puts the recap on the Calendar event it belongs to.',
    manualLabel: 'Add event from template',
    manualHint: 'Opens Google Calendar pre-filled, or download an .ics for any other calendar.',
  },
};

const TRUNCATION_MARK = '… open Meeti for the full notes';
const ADDRESS = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;
const MAX_RECIPIENTS = 20;
const MAX_SUBJECT = 120;
const MAX_MAILTO = 1800;

export function isGoogleCapability(value: unknown): value is GoogleCapability {
  return typeof value === 'string' && CAPABILITY_KEYS.includes(value as GoogleCapability);
}

export function capabilityLabel(key: GoogleCapability): string {
  return META[key].label;
}

export function enabledCapabilities(status?: GoogleCapabilityStatus | null): GoogleCapability[] {
  if (!status?.connected) return [];
  return CAPABILITY_KEYS.filter((key) => Boolean(status[FLAGS[key]]));
}

export function scopeTier(keys: GoogleCapability[]): GoogleScopes {
  const picked = CAPABILITY_KEYS.filter((key) => keys.includes(key));
  if (!picked.length) return 'basic';
  if (picked.length === CAPABILITY_KEYS.length) return 'full';
  return picked.join(',') as GoogleScopes;
}

export function togglePlan(key: GoogleCapability, status?: GoogleCapabilityStatus | null): GoogleTogglePlan {
  const current = enabledCapabilities(status);
  const name = capabilityLabel(key);

  if (!current.includes(key)) {
    const next = [...current, key];
    const kept = current.map(capabilityLabel).join(' and ');
    return {
      action: 'enable',
      scopes: scopeTier(next),
      label: 'Turn on',
      confirmText: '',
      note: `Google will ask you to approve ${name}${kept ? `, keeping ${kept} connected` : ''}.`,
    };
  }

  const remaining = current.filter((candidate) => candidate !== key);
  if (!remaining.length) {
    return {
      action: 'disconnect',
      scopes: 'basic',
      label: 'Turn off',
      confirmText: `Turn off ${name} and disconnect Google from Meeti?`,
      note: 'You can still download notes and send recaps manually.',
    };
  }

  const kept = remaining.map(capabilityLabel).join(' and ');
  return {
    action: 'reduce',
    scopes: scopeTier(remaining),
    label: 'Turn off',
    confirmText: `Turn off ${name}?`,
    note: `Google will ask for consent again without ${name}. ${kept} stays on.`,
  };
}

export function capabilityRows(status?: GoogleCapabilityStatus | null): CapabilityRow[] {
  return CAPABILITY_KEYS.map((key) => ({
    key,
    ...META[key],
    enabled: Boolean(status?.connected && status[FLAGS[key]]),
    plan: togglePlan(key, status),
  }));
}

export function exportFilename(title: string | null | undefined, format: 'pdf' | 'docx' | 'md' | 'txt' = 'pdf'): string {
  const base = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return `${base || 'meeting-notes'}.${format}`;
}

const EXPORT_MESSAGES: Record<number, string> = {
  401: 'Your Meeti session expired, so the file was not downloaded. Sign in again.',
  402: 'You have used every export in your plan this month. Copy the notes instead, or upgrade for more.',
  403: 'This meeting belongs to another account, so Meeti will not export it.',
  404: 'That meeting is no longer here, so there is nothing to download.',
  429: 'Too many exports at once. Wait a moment and try again.',
  503: 'The server could not count this export, so nothing was downloaded. Try again.',
};

export function exportFailureMessage(status?: number, fallback = 'The download did not start. Try again.'): string {
  if (typeof status === 'number' && EXPORT_MESSAGES[status]) return EXPORT_MESSAGES[status];
  return fallback;
}

function rawAddresses(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry ?? '').trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(/[\s,;]+/).map((entry) => entry.trim()).filter(Boolean);
  return [];
}

export function normalizeMailAddresses(value: unknown, limit = MAX_RECIPIENTS): string[] {
  const out: string[] = [];
  for (const entry of rawAddresses(value)) {
    if (!ADDRESS.test(entry)) continue;
    if (out.some((kept) => kept.toLowerCase() === entry.toLowerCase())) continue;
    out.push(entry);
    if (out.length >= limit) break;
  }
  return out;
}

function oneLine(value: string, max: number, fallback: string): string {
  const flat = String(value || '').replace(/\s*\r?\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!flat) return fallback;
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function blockText(value: string): string {
  const newline = String.fromCharCode(10);
  const carriage = String.fromCharCode(13);
  const uniform = String(value || '')
    .split(carriage + newline)
    .join(newline)
    .split(carriage)
    .join(newline);
  const kept: string[] = [];
  let blanks = 0;

  for (const line of uniform.split(newline)) {
    if (line.trim()) {
      blanks = 0;
      kept.push(line);
      continue;
    }
    blanks += 1;
    if (blanks > 2) continue;
    kept.push(line);
  }

  return kept.join(newline).trim();
}

export interface MailDraft {
  to: string[];
  subject: string;
  body: string;
  url: string;
  dropped: number;
  truncated: boolean;
}

export function buildMailDraft(input: { recipients: unknown; subject?: string; body?: string }, maxUrlLength = MAX_MAILTO): MailDraft {
  const to = normalizeMailAddresses(input.recipients);
  const dropped = Math.max(0, rawAddresses(input.recipients).length - to.length);
  const subject = oneLine(input.subject || '', MAX_SUBJECT, 'Meeting notes');

  if (!to.length) return { to, subject, body: '', url: '', dropped, truncated: false };

  const prefix = `mailto:${to.join(',')}`;
  const render = (body: string) =>
    `${prefix}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`;

  let core = blockText(input.body || '');
  let body = core;
  let url = render(body);
  let truncated = false;

  while (url.length > maxUrlLength && core.length) {
    const excess = url.length - maxUrlLength;
    core = core.slice(0, Math.max(0, core.length - excess - TRUNCATION_MARK.length - 8)).trimEnd();
    body = `${core} ${TRUNCATION_MARK}`.trim();
    truncated = true;
    url = render(body);
  }

  if (url.length > maxUrlLength && body) {
    body = '';
    url = render(body);
  }

  return { to, subject, body, url, dropped, truncated };
}

export function openMailDraft(draft: MailDraft): boolean {
  if (typeof window === 'undefined' || !draft.url) return false;
  window.location.href = draft.url;
  return true;
}

export function saveBlob(data: Blob | ArrayBuffer, filename: string, mime = 'application/octet-stream'): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;

  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'meeting-notes';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
  return true;
}
