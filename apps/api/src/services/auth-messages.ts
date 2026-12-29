import { config } from '../config';
import { emailService } from './email';
import { smsService } from './sms';
import { CODE_TTL_MS, RESET_TTL_MS } from './verification';

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#111827";

function minutes(ttlMs: number): number {
  return Math.max(1, Math.round(ttlMs / 60000));
}

export function resetLink(token: string): string {
  return `${config.app.url}/reset-password?token=${encodeURIComponent(token)}`;
}

export async function sendCodeEmail(
  to: string,
  code: string,
  purpose: 'email' | 'phone' | 'deletion'
): Promise<void> {
  const subject =
    purpose === 'email'
      ? 'Verify your Meeti email address'
      : purpose === 'deletion'
        ? 'Your Meeti account deletion code'
        : 'Your Meeti verification code';
  const warning =
    purpose === 'deletion'
      ? 'Entering it permanently deletes your account, every meeting, recording and note. Meeti cannot undo it.'
      : 'If you did not request it, ignore this message.';
  const text = `Your Meeti code is ${code}. It expires in ${minutes(CODE_TTL_MS)} minutes. ${warning}`;
  const html = `<div style="${FONT}"><p>Your Meeti code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p style="color:#6b7280;font-size:14px">It expires in ${minutes(
    CODE_TTL_MS
  )} minutes. ${warning}</p></div>`;

  await emailService.send({ to: [to], subject, html, text });
}

export async function sendCodeSms(to: string, code: string): Promise<void> {
  await smsService.send(to, `Your Meeti code is ${code}. It expires in ${minutes(CODE_TTL_MS)} minutes. Never share it.`);
}

export async function sendResetEmail(to: string, token: string): Promise<void> {
  const link = resetLink(token);
  const subject = 'Reset your Meeti password';
  const text = `Reset your Meeti password: ${link} The link expires in ${minutes(RESET_TTL_MS)} minutes. If you did not request it, you can ignore this email.`;
  const html = `<div style="${FONT}"><p>We received a request to reset your Meeti password.</p><p><a href="${link}" style="display:inline-block;background:#6d5ef0;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">Reset password</a></p><p style="color:#6b7280;font-size:14px">This link expires in ${minutes(
    RESET_TTL_MS
  )} minutes. If you did not request it, you can ignore this email and your password will stay unchanged.</p></div>`;

  await emailService.send({ to: [to], subject, html, text });
}
