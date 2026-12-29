import { describe, it, expect } from 'vitest';
import {
  UNAVAILABLE_COPY,
  canSubmitDelete,
  codeIssueMessage,
  deleteFailureMessage,
  deleteMethod,
  normalizeDeleteCode,
  resendLabel,
} from './account-deletion';

describe('deleteMethod', () => {
  it('waits for the server instead of guessing the account type', () => {
    expect(deleteMethod(null)).toBe('pending');
    expect(deleteMethod({ delivery: { email: true } })).toBe('pending');
    expect(canSubmitDelete({ method: 'pending', password: 'secret' })).toBe(false);
  });

  it('routes a password sign-up to the password field', () => {
    expect(deleteMethod({ has_password: true, delivery: { email: true } })).toBe('password');
  });

  it('routes a password-less sign-up to an emailed code', () => {
    expect(deleteMethod({ has_password: false, delivery: { email: true } })).toBe('code');
  });

  it('admits when no confirmation channel exists instead of promising a code', () => {
    expect(deleteMethod({ has_password: false, delivery: { email: false } })).toBe('unavailable');
    expect(canSubmitDelete({ method: 'unavailable', code: '123456' })).toBe(false);
    expect(UNAVAILABLE_COPY).toMatch(/cannot send email/);
    expect(UNAVAILABLE_COPY).not.toMatch(/test|staging|placeholder/i);
  });
});

describe('canSubmitDelete', () => {
  it('requires a complete code before a destructive request can fire', () => {
    expect(canSubmitDelete({ method: 'code', code: '12345' })).toBe(false);
    expect(canSubmitDelete({ method: 'code', code: '12ab56' })).toBe(false);
    expect(canSubmitDelete({ method: 'code', code: '123 456' })).toBe(true);
    expect(canSubmitDelete({ method: 'code', code: '123456789' })).toBe(false);
    expect(canSubmitDelete({ method: 'code', code: '123456', deleting: true })).toBe(false);
  });
});

describe('deleteFailureMessage', () => {
  it('names the mistake the user can act on', () => {
    expect(deleteFailureMessage({ method: 'password', status: 401 })).toMatch(/password does not match/);
    expect(deleteFailureMessage({ method: 'code', status: 429 })).toMatch(/Request a new one/);
    expect(deleteFailureMessage({ method: 'code', status: 400, message: 'That code has expired. Request a new one.' })).toMatch(
      /expired/
    );
  });

  it('never repeats a raw transport error back to the customer', () => {
    expect(deleteFailureMessage({ method: 'code', status: 500, message: 'insert or update on table "users" failed' })).toBe(
      'We could not delete your account. Please try again.'
    );
  });
});

describe('codeIssueMessage', () => {
  it('confirms where the code went', () => {
    expect(codeIssueMessage({ status: 200, destination: 'r•••••@studio.design' })).toMatch(/r•+@studio\.design/);
    expect(codeIssueMessage({ status: 200, destination: 'r•••••@studio.design' })).toMatch(/10 minutes/);
  });

  it('tells the truth about a throttled or undeliverable request', () => {
    expect(codeIssueMessage({ status: 429 })).toMatch(/just sent/);
    expect(codeIssueMessage({ status: 503 })).toMatch(/cannot send email/);
    expect(codeIssueMessage({ status: 502, message: 'We could not send the code right now. Please try again.' })).toMatch(
      /could not send the code/
    );
    expect(codeIssueMessage({ status: 500, message: 'connect ETIMEDOUT 10.0.0.1:587' })).toMatch(/try again/);
  });
});

describe('normalizeDeleteCode', () => {
  it('keeps only the digits a user can actually submit', () => {
    expect(normalizeDeleteCode(' 12-34-56 ')).toBe('123456');
    expect(normalizeDeleteCode('12345678')).toBe('123456');
    expect(normalizeDeleteCode(undefined)).toBe('');
  });
});

describe('resendLabel', () => {
  it('shows the countdown instead of a button that would be refused', () => {
    expect(resendLabel(45)).toBe('Resend code in 45s');
    expect(resendLabel(0)).toBe('Resend code');
  });
});
