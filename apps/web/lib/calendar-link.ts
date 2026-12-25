export interface CalendarMeetingInput {
  id: string;
  title?: string | null;
  details?: string | null;
  location?: string | null;
  start?: string | Date | null;
  end?: string | Date | null;
  durationSeconds?: number | null;
  url?: string | null;
}

export interface CalendarWindow {
  start: Date;
  end: Date;
}

const FALLBACK_TITLE = 'Meeti meeting';
const DEFAULT_DURATION_SECONDS = 3600;
const MAX_EVENT_SECONDS = 60 * 60 * 72;
const MAX_URL_DETAILS = 2000;
const ICS_LINE_LIMIT = 74;
const UID_DOMAIN = 'meeti.local';

function toDate(value: string | Date | null | undefined): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function resolveCalendarWindow(input: CalendarMeetingInput, now: Date = new Date()): CalendarWindow {
  const start = toDate(input.start) ?? now;
  const end = toDate(input.end);
  if (end && end.getTime() > start.getTime()) return { start, end };

  const raw = input.durationSeconds;
  let seconds = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.min(Math.round(raw), MAX_EVENT_SECONDS) : 0;
  if (!seconds) seconds = DEFAULT_DURATION_SECONDS;
  return { start, end: new Date(start.getTime() + seconds * 1000) };
}

function pad(value: number, size = 2): string {
  return String(Math.max(0, Math.floor(value))).padStart(size, '0');
}

export function toUtcStamp(date: Date): string {
  return `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T`
    + `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  const chars = Array.from(line);
  if (chars.length <= ICS_LINE_LIMIT) return line;

  const parts: string[] = [];
  let remaining = chars;
  let first = true;
  while (remaining.length) {
    const size = first ? ICS_LINE_LIMIT : ICS_LINE_LIMIT - 1;
    parts.push((first ? '' : ' ') + remaining.slice(0, size).join(''));
    remaining = remaining.slice(size);
    first = false;
  }
  return parts.join('\r\n');
}

function propertyLine(name: string, value: string, params?: Record<string, string>): string {
  const suffix = params ? Object.entries(params).map(([key, val]) => `;${key}=${val}`).join('') : '';
  return foldIcsLine(`${name}${suffix}:${value}`);
}

export function buildIcsDocument(input: CalendarMeetingInput, now: Date = new Date()): string {
  const window = resolveCalendarWindow(input, now);
  const stamp = toUtcStamp(now);
  const safeId = String(input.id ?? '').replace(/[^A-Za-z0-9._-]/g, '');
  const title = (input.title ?? '').trim() || FALLBACK_TITLE;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Meeti//MEETI Meeting Assistant//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    propertyLine('UID', `${safeId || stamp}@${UID_DOMAIN}`),
    propertyLine('DTSTAMP', stamp),
    propertyLine('DTSTART', toUtcStamp(window.start), { VALUE: 'DATE-TIME' }),
    propertyLine('DTEND', toUtcStamp(window.end), { VALUE: 'DATE-TIME' }),
    propertyLine('SUMMARY', escapeIcsText(title)),
  ];

  const details = (input.details ?? '').trim();
  if (details) lines.push(propertyLine('DESCRIPTION', escapeIcsText(details)));
  const location = (input.location ?? '').trim();
  if (location) lines.push(propertyLine('LOCATION', escapeIcsText(location)));
  if (input.url) lines.push(foldIcsLine(`URL:${String(input.url).trim()}`));
  lines.push('STATUS:CONFIRMED', 'TRANSP:OPAQUE', 'SEQUENCE:0', 'END:VEVENT', 'END:VCALENDAR');

  return `${lines.join('\r\n')}\r\n`;
}

export function buildGoogleCalendarUrl(input: CalendarMeetingInput, now: Date = new Date()): string {
  const window = resolveCalendarWindow(input, now);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: (input.title ?? '').trim() || FALLBACK_TITLE,
    dates: `${toUtcStamp(window.start)}/${toUtcStamp(window.end)}`,
    ctz: 'UTC',
    trp: 'false',
  });

  const details = (input.details ?? '').trim();
  if (details) params.set('details', details.slice(0, MAX_URL_DETAILS));
  const location = (input.location ?? '').trim();
  if (location) params.set('location', location);

  return `https://www.google.com/calendar/render?${params.toString()}`;
}

export function downloadIcs(input: CalendarMeetingInput, filename = 'meeti-meeting.ics', now: Date = new Date()): boolean {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL.createObjectURL !== 'function') return false;

  const blob = new Blob([buildIcsDocument(input, now)], { type: 'text/calendar;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'meeti-meeting.ics';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
  return true;
}
