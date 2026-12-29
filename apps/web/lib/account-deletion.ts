export type DeleteMethod = 'password' | 'code' | 'unavailable' | 'pending';

export interface DeleteStateInput {
  has_password?: boolean;
  delivery?: { email?: boolean; sms?: boolean } | null;
}

export function deleteMethod(state: DeleteStateInput | null | undefined): DeleteMethod {
  if (typeof state?.has_password !== 'boolean') return 'pending';
  if (state.has_password) return 'password';
  if (state.delivery?.email) return 'code';
  return 'unavailable';
}

export function canSubmitDelete(input: {
  method: DeleteMethod;
  deleting?: boolean;
  password?: string;
  code?: string;
}): boolean {
  if (input.deleting) return false;
  if (input.method === 'unavailable' || input.method === 'pending') return false;
  if (input.method === 'password') return String(input.password ?? '').length > 0;
  return String(input.code ?? '').replace(/\D/g, '').length === 6;
}

export function normalizeDeleteCode(code: unknown): string {
  return String(code ?? '').replace(/\D/g, '').slice(0, 6);
}

export function deleteFailureMessage(input: {
  method: DeleteMethod;
  status?: number;
  message?: string;
}): string {
  if (input.method === 'password' && input.status === 401) {
    return 'That password does not match. Try again or ask for a code by email.';
  }
  if (input.status === 429) {
    return 'Too many incorrect codes. Request a new one before trying again.';
  }
  if (input.status === 400 && input.message) return input.message;
  return 'We could not delete your account. Please try again.';
}

export function codeIssueMessage(input: { status?: number; message?: string; destination?: string }): string {
  if (input.status === 200 && input.destination) {
    return `Enter the code we sent to ${input.destination}. It expires in 10 minutes.`;
  }
  if (input.status === 429) return 'A code was just sent. Wait for the timer before requesting another.';
  if (input.status === 503) return 'This server cannot send email, so a code cannot be delivered here.';
  if (input.status === 400 && input.message) return input.message;
  return 'We could not send the code right now. Please try again.';
}

export function resendLabel(seconds: number): string {
  return seconds > 0 ? `Resend code in ${seconds}s` : 'Resend code';
}

export const UNAVAILABLE_COPY =
  'This account has no password and this server cannot send email, so self-service deletion is unavailable. Contact support to remove your data.';
