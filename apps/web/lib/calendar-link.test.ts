import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildGoogleCalendarUrl,
  buildIcsDocument,
  downloadIcs,
  escapeIcsText,
  resolveCalendarWindow,
  toUtcStamp,
  type CalendarMeetingInput,
} from './calendar-link';

const NOW = new Date('2026-12-25T09:00:00.000Z');
const START = new Date('2027-01-12T14:30:00.000Z');

function base(overrides: Partial<CalendarMeetingInput> = {}): CalendarMeetingInput {
  return {
    id: '4f90f88f-e37f-4161-8c8c-3ed64e6b27a1',
    title: 'Q1 roadmap review',
    start: START.toISOString(),
    durationSeconds: 2700,
    ...overrides,
  };
}

function unfold(document: string): Record<string, string> {
  const physical = document.split('\r\n');
  const logical: string[] = [];
  for (const line of physical) {
    if (/^[ \t]/.test(line) && logical.length) logical[logical.length - 1] += line.slice(1);
    else logical.push(line);
  }
  const map: Record<string, string> = {};
  for (const line of logical) {
    const separator = line.indexOf(':');
    if (separator > 0) map[line.slice(0, separator)] = line.slice(separator + 1);
  }
  return map;
}

describe('toUtcStamp', () => {
  it('renders the RFC 5545 UTC form', () => {
    expect(toUtcStamp(START)).toBe('20270112T143000Z');
  });

  it('pads a single digit month, day and time', () => {
    expect(toUtcStamp(new Date(Date.UTC(2027, 2, 4, 5, 6, 7)))).toBe('20270304T050607Z');
  });

  it('uses UTC rather than the local zone', () => {
    expect(toUtcStamp(new Date('2027-01-12T23:30:00+05:30'))).toBe('20270112T180000Z');
  });
});

describe('resolveCalendarWindow', () => {
  it('honours an explicit end', () => {
    const window = resolveCalendarWindow(base({ end: new Date(START.getTime() + 600_000).toISOString() }), NOW);
    expect(window.end.getTime() - window.start.getTime()).toBe(600_000);
  });

  it('falls back to the recorded duration', () => {
    const window = resolveCalendarWindow(base(), NOW);
    expect(window.start.toISOString()).toBe(START.toISOString());
    expect(window.end.getTime() - window.start.getTime()).toBe(2700_000);
  });

  it('ignores an end that precedes the start and keeps the duration', () => {
    const window = resolveCalendarWindow(base({ end: new Date(START.getTime() - 1000).toISOString() }), NOW);
    expect(window.end.getTime()).toBeGreaterThan(window.start.getTime());
    expect(window.end.getTime() - window.start.getTime()).toBe(2700_000);
  });

  it.each([['not a date'], [''], [null], [undefined]])('treats an unusable start %j as now', (value) => {
    const window = resolveCalendarWindow(base({ start: value as string | Date | null | undefined, end: null }), NOW);
    expect(window.start.toISOString()).toBe(NOW.toISOString());
  });

  it('defaults to one hour without any timing signal', () => {
    const window = resolveCalendarWindow({ id: 'x', start: START.toISOString() }, NOW);
    expect(window.end.getTime() - window.start.getTime()).toBe(3600_000);
  });

  it.each([[0], [-40], [NaN], [Infinity], ['7200' as unknown as number]])('rejects a nonsensical duration %j', (value) => {
    const window = resolveCalendarWindow({ id: 'x', start: START.toISOString(), durationSeconds: value }, NOW);
    expect(window.end.getTime() - window.start.getTime()).toBe(3600_000);
  });

  it('caps an absurdly long event at three days', () => {
    const window = resolveCalendarWindow({ id: 'x', start: START.toISOString(), durationSeconds: 10_000_000 }, NOW);
    expect(window.end.getTime() - window.start.getTime()).toBe(259_200_000);
  });
});

describe('escapeIcsText', () => {
  it('escapes the four structural characters', () => {
    expect(escapeIcsText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
  });

  it('normalises CRLF and lone CR to \\n', () => {
    expect(escapeIcsText('a\r\nb\rc')).toBe('a\\nb\\nc');
  });
});

describe('buildIcsDocument', () => {
  it('produces a calendar with one event and CRLF terminators', () => {
    const document = buildIcsDocument(base(), NOW);
    expect(document.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(document.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(document).not.toMatch(/[^\r]\n/);
    expect(document.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(document.match(/END:VEVENT/g)).toHaveLength(1);
    const fields = unfold(document);
    expect(fields.VERSION).toBe('2.0');
    expect(fields.METHOD).toBe('PUBLISH');
    expect(fields.PRODID).toContain('Meeti');
    expect(fields.UID).toBe('4f90f88f-e37f-4161-8c8c-3ed64e6b27a1@meeti.local');
    expect(fields.DTSTAMP).toBe('20261225T090000Z');
  });

  it('writes the window in UTC and keeps the summary readable', () => {
    const fields = unfold(buildIcsDocument(base(), NOW));
    expect(fields['DTSTART;VALUE=DATE-TIME']).toBe('20270112T143000Z');
    expect(fields['DTEND;VALUE=DATE-TIME']).toBe('20270112T151500Z');
    expect(fields.SUMMARY).toBe('Q1 roadmap review');
    expect(fields.STATUS).toBe('CONFIRMED');
  });

  it('folds long lines so no physical line exceeds the protocol limit', () => {
    const document = buildIcsDocument(base({ details: 'Decision: ship on 12 Jan; owner: Rivan. '.repeat(12) }), NOW);
    for (const line of document.split('\r\n')) {
      expect([...line].length).toBeLessThanOrEqual(75);
    }
    expect(document).toContain('\r\n ');
  });

  it('reconstructs the exact description after unfolding', () => {
    const details = 'We agreed; ship it, then measure.\nSecond line with \\ backslash.';
    const document = buildIcsDocument(base({ details }), NOW);
    expect(unfold(document).DESCRIPTION).toBe(escapeIcsText(details));
    expect(unfold(document).DESCRIPTION).toContain('\\;');
    expect(unfold(document).DESCRIPTION).toContain('\\,');
    expect(unfold(document).DESCRIPTION).toContain('\\\\');
  });

  it('omits optional properties rather than writing empty ones', () => {
    const fields = unfold(buildIcsDocument({ id: 'bare', start: START.toISOString() }, NOW));
    expect(fields.DESCRIPTION).toBeUndefined();
    expect(fields.LOCATION).toBeUndefined();
    expect(fields.URL).toBeUndefined();
    expect(fields.SUMMARY).toBe('Meeti meeting');
  });

  it('keeps a link unescaped because it is a URI, not text', () => {
    const fields = unfold(buildIcsDocument(base({ url: 'https://meet.google.com/abc-defg-hij' }), NOW));
    expect(fields.URL).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('gives two meetings two stable identities', () => {
    expect(unfold(buildIcsDocument(base(), NOW)).UID)
      .not.toBe(unfold(buildIcsDocument(base({ id: 'other-meeting' }), NOW)).UID);
  });
});

describe('buildGoogleCalendarUrl', () => {
  it('opens the new-event form without any credential', () => {
    const url = new URL(buildGoogleCalendarUrl(base(), NOW));
    expect(url.origin).toBe('https://www.google.com');
    expect(url.pathname).toBe('/calendar/render');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('text')).toBe('Q1 roadmap review');
    expect(url.searchParams.get('dates')).toBe('20270112T143000Z/20270112T151500Z');
    expect(url.searchParams.get('trp')).toBe('false');
  });

  it('carries the agenda and the location', () => {
    const url = new URL(buildGoogleCalendarUrl(base({ details: 'Review the roadmap', location: 'Berlin' }), NOW));
    expect(url.searchParams.get('details')).toBe('Review the roadmap');
    expect(url.searchParams.get('location')).toBe('Berlin');
  });

  it('caps the URL payload so the link stays usable', () => {
    const url = new URL(buildGoogleCalendarUrl(base({ details: 'x'.repeat(9000) }), NOW));
    expect((url.searchParams.get('details') ?? '').length).toBe(2000);
    expect(url.toString().length).toBeLessThan(2400);
  });

  it('asks for the user own timezone handling instead of assuming one', () => {
    const url = new URL(buildGoogleCalendarUrl(base(), NOW));
    expect(url.searchParams.get('ctz')).toBe('UTC');
  });
});

describe('the calendar path needs no backend', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds both artefacts without a network call or an env var', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const saved = process.env.NEXT_PUBLIC_API_URL;
    delete process.env.NEXT_PUBLIC_API_URL;

    const document = buildIcsDocument(base(), NOW);
    const url = buildGoogleCalendarUrl(base(), NOW);

    expect(document).toContain('BEGIN:VEVENT');
    expect(url).toContain('action=TEMPLATE');
    expect(fetchSpy).not.toHaveBeenCalled();
    if (saved !== undefined) process.env.NEXT_PUBLIC_API_URL = saved;
  });

  it('refuses to download outside a browser instead of throwing', () => {
    expect(typeof document).toBe('undefined');
    expect(() => downloadIcs(base(), 'roadmap.ics', NOW)).not.toThrow();
    expect(downloadIcs(base(), 'roadmap.ics', NOW)).toBe(false);
  });
});
