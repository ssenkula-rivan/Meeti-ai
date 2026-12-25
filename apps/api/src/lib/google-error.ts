import { AppError } from '../middleware/error-handler';

export const MAX_DETAIL_LENGTH = 240;

const NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'ERR_NETWORK',
  'UND_ERR_CONNECT_TIMEOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const OAUTH_CODES = new Set([
  'invalid_grant',
  'revoked_token',
  'token_expired',
  'access_denied',
]);

export interface GoogleErrorFacts {
  status: number | null;
  code: string | null;
  reason: string | null;
  detail: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function firstStatus(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 100 && candidate <= 599) {
      return candidate;
    }
  }
  return null;
}

function firstString(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return null;
}

export function sanitizeGoogleDetail(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\b(?:https?|ftp):\/\/\S+/gi, '[url]')
    .replace(/\bya29\.[A-Za-z0-9_\-~+/=]+/g, '[token]')
    .replace(/\b1\/\/[A-Za-z0-9_\-~+/=.?]+/g, '[token]')
    .replace(/\bsya\/[A-Za-z0-9_\-~+/=.?]+/g, '[token]')
    .replace(/\bowner-wrapped:[A-Za-z0-9_\-~+/=.?]+/gi, '[token]')
    .replace(/Bearer\s+[A-Za-z0-9_\-~+/=.]+/gi, 'Bearer [token]')
    .replace(/\bGOCSPX-[A-Za-z0-9_\-~+/]+/g, '[secret]')
    .replace(/\bAIza[0-9A-Za-z_\-]{16,}/g, '[secret]')
    .replace(/\bclient[_-]?secret[\s:=]*["']?[A-Za-z0-9_\-~+/]{4,}/gi, 'client_secret [secret]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > MAX_DETAIL_LENGTH ? `${cleaned.slice(0, MAX_DETAIL_LENGTH - 1)}…` : cleaned;
}

export function readGoogleError(error: unknown): GoogleErrorFacts {
  const envelope = asRecord(error);
  const response = asRecord(envelope.response);
  const payload = asRecord(response.data);
  const apiError = asRecord(payload.error);
  const oauthError = typeof payload.error === 'string' ? payload.error : null;

  const status = firstStatus(response.status, envelope.status, apiError.code, payload.code);

  const entries = Array.isArray(apiError.errors) ? apiError.errors.map(asRecord) : [];
  const reason = firstString(
    apiError.reason,
    ...entries.map((entry) => entry.reason),
    oauthError,
    typeof envelope.code === 'string' ? envelope.code : null,
  );

  const oauthDetail = oauthError
    ? `${oauthError}${typeof payload.error_description === 'string' ? `: ${payload.error_description}` : ''}`
    : null;

  const detail = sanitizeGoogleDetail(
    firstString(
      apiError.message,
      oauthDetail,
      typeof envelope.message === 'string' ? envelope.message : null,
    ),
  );

  return {
    status,
    code: typeof envelope.code === 'string' ? envelope.code : null,
    reason: typeof reason === 'string' ? reason : null,
    detail,
  };
}

export function describeGoogleError(label: string, error: unknown): Record<string, unknown> {
  const facts = readGoogleError(error);
  return {
    scope: 'google',
    label,
    status: facts.status,
    code: facts.code,
    reason: facts.reason,
    detail: facts.detail,
  };
}

export function logGoogleError(label: string, error: unknown): void {
  console.error(JSON.stringify(describeGoogleError(label, error)));
}

export function logBookkeepingError(label: string, error: unknown): void {
  const facts = readGoogleError(error);
  console.error(JSON.stringify({
    scope: 'bookkeeping',
    label,
    status: facts.status,
    code: facts.code,
    detail: facts.detail,
  }));
}

function accessNotConfiguredMessage(detail: string | null): string {
  const match = detail?.match(/Google\s+([A-Za-z0-9][A-Za-z0-9 .'-]{2,40}?)\s+API\b/i);
  const api = match ? `${match[1].trim().toLowerCase()} api` : null;
  return api
    ? `The ${api} is not enabled for the connected Google project. Enable it in Google Cloud Console and retry.`
    : 'That Google API is not enabled for the connected Google project. Enable it in Google Cloud Console and retry.';
}

export function mapGoogleError(fallbackMessage: string, error: unknown): AppError {
  const { status, code, reason, detail } = readGoogleError(error);
  const normalizedReason = (reason ?? code ?? '').toLowerCase();
  const quoted = detail ? ` Google said: ${detail}` : '';

  if (status === null && code && NETWORK_CODES.has(code)) {
    return new AppError(502, 'Google is not responding. Try again in a moment.');
  }

  if (normalizedReason === 'accessnotconfigured' || normalizedReason === 'consumer_key_invalid') {
    return new AppError(502, accessNotConfiguredMessage(detail));
  }

  if (normalizedReason === 'invalid_client' || normalizedReason === 'unauthorized_client') {
    return new AppError(502, 'Google does not recognise this integration. Reconnect your Google account.');
  }

  if (OAUTH_CODES.has(normalizedReason)) {
    return new AppError(401, 'Your Google session is no longer valid. Reconnect your Google account.');
  }

  const needsReconnect =
    normalizedReason === 'insufficientpermissions' ||
    normalizedReason === 'userinfoscoperequired';

  if (status === 401 || (status === 403 && needsReconnect)) {
    return new AppError(401, 'Google did not grant the access this action needs. Reconnect your Google account.');
  }

  switch (status) {
    case 400:
      return new AppError(400, `Google rejected the request.${detail ? ` ${detail}` : ' Check the meeting times and try again.'}`);
    case 403:
      return new AppError(403, `Google refused this action.${quoted || ' Reconnect your Google account and retry.'}`);
    case 404:
      return new AppError(404, 'Google could not find that item. It may have been deleted outside Meeti.');
    case 409:
      return new AppError(409, 'Google already has a matching item. Nothing was changed.');
    case 410:
      return new AppError(410, 'That item no longer exists in Google.');
    case 429:
      return new AppError(429, 'Google is rate limiting this action. Try again in a minute.');
    default:
      break;
  }

  if (status !== null && status >= 500) {
    return new AppError(502, 'Google is temporarily unavailable. Try again shortly.');
  }

  return new AppError(500, fallbackMessage);
}
