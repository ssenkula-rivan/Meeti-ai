import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';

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
      error: limit ? `${failure.replace('.', '')} It cannot be larger than ${limit}.` : failure,
      status
    });
  }

  console.error('Unhandled error:', err);

  return res.status(500).json({
    error: 'Internal server error',
    status: 500
  });
}
