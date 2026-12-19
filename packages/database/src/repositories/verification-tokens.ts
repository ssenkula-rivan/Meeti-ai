import { Queryable, IVerificationTokenRepository } from '../interfaces';
import { VerificationToken, VerificationPurpose } from '../types';

export class VerificationTokenRepository implements IVerificationTokenRepository {
  constructor(private db: Queryable) {}

  async create(token: {
    userId: string;
    purpose: VerificationPurpose;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<VerificationToken> {
    const result = await this.db.queryOne<VerificationToken>(
      `INSERT INTO verification_tokens (user_id, purpose, token_hash, expires_at)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [token.userId, token.purpose, token.tokenHash, token.expiresAt]
    );
    if (!result) throw new Error('Failed to create verification token');
    return result;
  }

  async findLatest(userId: string, purpose: VerificationPurpose): Promise<VerificationToken | null> {
    return this.db.queryOne<VerificationToken>(
      `SELECT * FROM verification_tokens
       WHERE user_id = $1 AND purpose = $2 AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [userId, purpose]
    );
  }

  async findByHash(tokenHash: string): Promise<VerificationToken | null> {
    return this.db.queryOne<VerificationToken>(
      `SELECT * FROM verification_tokens WHERE token_hash = $1 AND consumed_at IS NULL LIMIT 1`,
      [tokenHash]
    );
  }

  async markConsumed(id: string): Promise<void> {
    await this.db.query(
      `UPDATE verification_tokens SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL`,
      [id]
    );
  }

  async registerAttempt(id: string): Promise<void> {
    await this.db.query(`UPDATE verification_tokens SET attempts = attempts + 1 WHERE id = $1`, [id]);
  }

  async revoke(userId: string, purpose: VerificationPurpose): Promise<void> {
    await this.db.query(
      `UPDATE verification_tokens SET consumed_at = NOW()
       WHERE user_id = $1 AND purpose = $2 AND consumed_at IS NULL`,
      [userId, purpose]
    );
  }
}
