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

  console.error('Unhandled error:', err);

  return res.status(500).json({
    error: 'Internal server error',
    status: 500
  });
}
