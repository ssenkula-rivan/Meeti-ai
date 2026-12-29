import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { AppError } from './error-handler';
import { Credential, isRevokedCredential, parseCredential } from '../services/session-revocation';

export interface AuthRequest extends Request {
  userId?: string;
  credential?: Credential;
}

export function authenticate(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(401, 'Authentication required');
  }

  const token = authHeader.substring(7);

  try {
    const decoded = jwt.verify(token, config.jwt.secret) as Record<string, unknown>;
    const credential = parseCredential({
      userId: decoded.userId,
      iat: decoded.iat,
      exp: decoded.exp,
      jti: decoded.jti,
    });

    if (!credential || isRevokedCredential(credential)) {
      throw new AppError(401, 'Your session has ended. Please sign in again.');
    }

    req.userId = credential.userId;
    req.credential = credential;
    next();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(401, 'Invalid or expired token');
  }
}
