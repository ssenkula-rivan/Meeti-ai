import { describe, expect, it } from 'vitest';
import {
  buildMailDraft,
  capabilityRows,
  enabledCapabilities,
  exportFailureMessage,
  exportFilename,
  isGoogleCapability,
  normalizeMailAddresses,
  openMailDraft,
  saveBlob,
  scopeTier,
  togglePlan,
} from './google-sync';

const NONE = { connected: false, canUseDrive: false, canUseGmail: false, canUseCalendar: false };
const ALL = { connected: true, canUseDrive: true, canUseGmail: true, canUseCalendar: true };
const DRIVE_ONLY = { connected: true, canUseDrive: true, canUseGmail: false, canUseCalendar: false };
const DRIVE_GMAIL = { connected: true, canUseDrive: true, canUseGmail: true, canUseCalendar: false };

describe('enabledCapabilities', () => {
  it('reads nothing when Google is not connected', () => {
    expect(enabledCapabilities(NONE)).toEqual([]);
    expect(enabledCapabilities(null)).toEqual([]);
    expect(enabledCapabilities(undefined)).toEqual([]);
  });

  it('ignores granted flags on a disconnected account', () => {
    expect(enabledCapabilities({ connected: false, canUseDrive: true })).toEqual([]);
  });

  it('keeps the canonical order', () => {
    expect(enabledCapabilities({ connected: true, canUseCalendar: true, canUseDrive: true })).toEqual(['drive', 'calendar']);
  });
});

describe('scopeTier', () => {
  it('falls back to basic with no capability', () => {
    expect(scopeTier([])).toBe('basic');
  });

  it('names a single capability', () => {
    expect(scopeTier(['gmail'])).toBe('gmail');
  });

  it('combines two capabilities in canonical order, deduped', () => {
    expect(scopeTier(['calendar', 'drive', 'drive'])).toBe('drive,calendar');
  });

  it('collapses three capabilities into full', () => {
    expect(scopeTier(['calendar', 'gmail', 'drive'])).toBe('full');
  });
});

describe('togglePlan', () => {
  it('asks for one capability when nothing is granted yet', () => {
    const plan = togglePlan('drive', NONE);
    expect(plan).toMatchObject({ action: 'enable', scopes: 'drive', label: 'Turn on' });
    expect(plan.note).toContain('Google Drive sync');
    expect(plan.note).not.toContain('keeping');
  });

  it('keeps the capabilities already on when turning one on', () => {
    expect(togglePlan('calendar', DRIVE_GMAIL).scopes).toBe('full');
    expect(togglePlan('gmail', DRIVE_ONLY).scopes).toBe('drive,gmail');
    expect(togglePlan('calendar', NONE).scopes).toBe('calendar');
  });

  it('re-consents with only the remaining capabilities when turning one off', () => {
    const plan = togglePlan('drive', DRIVE_GMAIL);
    expect(plan).toMatchObject({ action: 'reduce', scopes: 'gmail', label: 'Turn off' });
    expect(plan.confirmText).toContain('Google Drive sync');
    expect(plan.note).toContain('Gmail follow-ups stays on');
  });

  it('disconnects when the last capability would go off', () => {
    expect(togglePlan('drive', DRIVE_ONLY)).toMatchObject({ action: 'disconnect', scopes: 'basic' });
    expect(togglePlan('gmail', DRIVE_GMAIL)).toMatchObject({ action: 'reduce', scopes: 'drive' });
  });

  it('treats turning off a capability that is already off as turning it on', () => {
    expect(togglePlan('gmail', NONE).action).toBe('enable');
  });
});

describe('capabilityRows', () => {
  it('exposes exactly the three rows the integrations page renders', () => {
    const rows = capabilityRows(NONE);
    expect(rows.map((row) => row.key)).toEqual(['drive', 'gmail', 'calendar']);
    expect(rows.map((row) => row.label)).toEqual([
      'Google Drive sync',
      'Gmail follow-ups',
      'Google Calendar attach',
    ]);
    expect(rows.every((row) => !row.enabled)).toBe(true);
  });

  it('marks a granted capability active with its own turn-off plan', () => {
    const [drive] = capabilityRows(DRIVE_ONLY);
    expect(drive.enabled).toBe(true);
    expect(drive.plan.action).toBe('disconnect');
  });

  it('offers a manual hint for every capability that is off', () => {
    const rows = capabilityRows(DRIVE_ONLY);
    expect(rows[0].manualHint).toContain('Drive');
    expect(rows[1].manualHint).toContain('mail app');
  });

  it('shows all three as off when the status payload is missing', () => {
    expect(capabilityRows().filter((row) => row.enabled)).toHaveLength(0);
    expect(capabilityRows().every((row) => row.plan.action === 'enable')).toBe(true);
  });
});

describe('isGoogleCapability', () => {
  it('accepts only the real capability keys', () => {
    expect(['drive', 'gmail', 'calendar'].every(isGoogleCapability)).toBe(true);
    expect(isGoogleCapability('full')).toBe(false);
    expect(isGoogleCapability('drive,gmail')).toBe(false);
    expect(isGoogleCapability(null)).toBe(false);
  });
});

describe('exportFilename', () => {
  it('slugifies the meeting title for the requested format', () => {
    expect(exportFilename('Q1 Pricing Review!', 'pdf')).toBe('q1-pricing-review.pdf');
    expect(exportFilename('Électro // Meetup', 'docx')).toBe('lectro-meetup.docx');
  });

  it('never produces a hidden or extensionless file', () => {
    expect(exportFilename('', 'docx')).toBe('meeting-notes.docx');
    expect(exportFilename('../../windows', 'md')).toBe('windows.md');
    expect(exportFilename(null)).toBe('meeting-notes.pdf');
  });

  it('keeps the name inside a filesystem-safe length', () => {
    expect(exportFilename('a'.repeat(300), 'pdf').length).toBeLessThanOrEqual(64);
  });
});

describe('exportFailureMessage', () => {
  it('names the reasons a customer can act on', () => {
    expect(exportFailureMessage(401)).toContain('session');
    expect(exportFailureMessage(402)).toContain('export');
    expect(exportFailureMessage(429)).toContain('Wait a moment');
  });

  it('does not invent a reason for an unknown status', () => {
    expect(exportFailureMessage(500)).toBe('The download did not start. Try again.');
    expect(exportFailureMessage(undefined, 'offline')).toBe('offline');
  });
});

describe('normalizeMailAddresses', () => {
  it('splits a free-text field and drops junk', () => {
    expect(normalizeMailAddresses('a@studio.design, bad@,  b@x.io ;a@studio.design')).toEqual([
      'a@studio.design',
      'b@x.io',
    ]);
  });

  it('accepts an array too', () => {
    expect(normalizeMailAddresses(['one@x.io', '', 'two@x.io'])).toEqual(['one@x.io', 'two@x.io']);
  });

  it('caps the recipient list', () => {
    expect(normalizeMailAddresses(Array.from({ length: 40 }, (_, i) => `u${i}@x.io`), 25)).toHaveLength(25);
  });

  it('rejects anything without a dot in the domain', () => {
    expect(normalizeMailAddresses('local@host')).toEqual([]);
    expect(normalizeMailAddresses(null)).toEqual([]);
  });
});

describe('buildMailDraft', () => {
  it('builds a mailto link with the recap inside the body', () => {
    const draft = buildMailDraft({
      recipients: 'rivan@studio.design',
      subject: 'Notes: Q1 pricing',
      body: 'Decided to ship.\n\nActions:\n- Price page',
    });
    const url = new URL(draft.url);

    expect(draft.to).toEqual(['rivan@studio.design']);
    expect(url.protocol).toBe('mailto:');
    expect(url.pathname).toBe('rivan@studio.design');
    expect(decodeURIComponent(url.searchParams.get('subject') || '')).toBe('Notes: Q1 pricing');
    expect(decodeURIComponent(url.searchParams.get('body') || '')).toContain('Actions:\n- Price page');
    expect(draft.truncated).toBe(false);
    expect(draft.dropped).toBe(0);
  });

  it('refuses to build a draft with no valid recipient', () => {
    const draft = buildMailDraft({ recipients: 'not-an-email', body: 'secret notes' });
    expect(draft).toMatchObject({ to: [], url: '', body: '', dropped: 1 });
  });

  it('flattens newlines out of the subject so it cannot fake a second header', () => {
    const draft = buildMailDraft({
      recipients: 'a@x.io',
      subject: 'Ship it\nBcc: everyone@x.io',
      body: 'x',
    });
    expect(draft.subject).toBe('Ship it Bcc: everyone@x.io');
    expect(draft.url).not.toContain('%0A');
  });

  it('trims the body to the url budget and says so', () => {
    const draft = buildMailDraft({ recipients: 'a@x.io', subject: 's', body: 'lorem '.repeat(400) }, 400);
    expect(draft.truncated).toBe(true);
    expect(draft.url.length).toBeLessThanOrEqual(400);
    expect(draft.body.endsWith('open Meeti for the full notes')).toBe(true);
    expect(draft.body.match(/open Meeti for the full notes/g)).toHaveLength(1);
  });

  it('drops the body entirely when the address list alone blows the budget', () => {
    const recipients = Array.from({ length: 20 }, (_, i) => `person${i}@longdomainname.example`).join(',');
    const draft = buildMailDraft({ recipients, subject: 's', body: 'a'.repeat(500) }, 260);
    expect(draft.body).toBe('');
    expect(draft.truncated).toBe(true);
  });

  it('defaults the subject when the caller leaves it blank', () => {
    expect(buildMailDraft({ recipients: 'a@x.io' }).subject).toBe('Meeting notes');
  });
});

describe('browser guards', () => {
  it('report failure instead of throwing outside a browser', () => {
    expect(saveBlob(new Blob(['x']), 'notes.pdf')).toBe(false);
    expect(openMailDraft(buildMailDraft({ recipients: 'a@x.io', body: 'hi' }))).toBe(false);
  });
});
