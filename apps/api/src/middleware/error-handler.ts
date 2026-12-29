import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { config } from '../config';

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public message: string,
    public isOperational = true
  ) {
    super(message);
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

const REQUEST_PARSE_FAILURES: Record<string, string> = {
  'entity.parse.failed': 'The request body is not valid JSON.',
  'entity.verify.failed': 'The request body could not be verified.',
  'entity.too.large': 'The request body is too large.',
  'encoding.unsupported': 'That content encoding is not supported.',
  'charset.unsupported': 'That character set is not supported.'
};

interface UploadFailure {
  status: number;
  message: string;
  limit?: boolean;
}

const UPLOAD_RECEIPT_FAILURES: Record<string, UploadFailure> = {
  LIMIT_FILE_SIZE: { status: 413, message: 'That recording is too large to upload.', limit: true },
  LIMIT_UNEXPECTED_FILE: { status: 400, message: 'The audio file was not sent in the upload field.' },
  LIMIT_FILE_COUNT: { status: 400, message: 'Only one recording can be uploaded at a time.' },
  LIMIT_FIELD_VALUE: { status: 400, message: 'One of the upload fields is too long.' },
  LIMIT_FIELD_KEY: { status: 400, message: 'One of the upload field names is too long.' },
  LIMIT_PART_COUNT: { status: 400, message: 'That upload has too many parts.' }
};

function formatBytes(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  if (value >= 1024 * 1024) {
    const megabytes = value / 1024 / 1024;
    return `${megabytes % 1 === 0 ? megabytes : megabytes.toFixed(1)} MB`;
  }
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} bytes`;
}

export function errorHandler(
  err: Error | AppError,
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: err.message,
      status: err.statusCode
    });
  }

  if (err instanceof ZodError) {
    const issue = err.issues?.[0] || (err as any).errors?.[0];
    const field = issue?.path?.filter((part: unknown) => typeof part === 'string' || typeof part === 'number').join('.');
    return res.status(400).json({
      error: issue?.message || 'Invalid request',
      ...(field ? { field } : {}),
      status: 400
    });
  }

  const multerError = err as unknown as { name?: string; code?: string };
  const uploadFailure = multerError?.name === 'MulterError'
    ? UPLOAD_RECEIPT_FAILURES[String(multerError.code)]
    : undefined;
  if (uploadFailure) {
    const limit = uploadFailure.limit ? formatBytes(config.limits.maxUploadBytes) : undefined;
    const message = limit ? `${uploadFailure.message} It cannot be larger than ${limit}.` : uploadFailure.message;
    return res.status(uploadFailure.status).json({
      error: message,
      status: uploadFailure.status
    });
  }

  const code = typeof (err as unknown as Record<string, unknown>).type === 'string'
    ? String((err as unknown as Record<string, unknown>).type)
    : undefined;
  const failure = code ? REQUEST_PARSE_FAILURES[code] : undefined;
  if (failure) {
    const reported = (err as unknown as Record<string, unknown>).status ||
      (err as unknown as Record<string, unknown>).statusCode;
    const status = typeof reported === 'number' && reported >= 400 && reported < 500 ? reported : 400;
    const limit = code === 'entity.too.large' ? formatBytes((err as unknown as Record<string, unknown>).limit) : undefined;
    return res.status(status).json({
      error: limit ? `${failure} It cannot be larger than ${limit}.` : failure,
      status
    });
  }

  console.error('Unhandled error:', err);

  return res.status(500).json({
    error: 'Internal server error',
    status: 500
  });
}
