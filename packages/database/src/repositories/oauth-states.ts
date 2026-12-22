import { Queryable, IOAuthStateRepository } from '../interfaces';
import { OAuthState, OAuthFlowPurpose } from '../types';

export class OAuthStateRepository implements IOAuthStateRepository {
  constructor(private db: Queryable) {}

  async issue(state: {
    stateHash: string;
    purpose: OAuthFlowPurpose;
    userId?: string | null;
    scopes?: string | null;
    codeVerifier?: string | null;
    expiresAt: Date;
  }): Promise<OAuthState> {
    const result = await this.db.queryOne<OAuthState>(
      `INSERT INTO oauth_states (user_id, purpose, scopes, state_hash, code_verifier, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [
        state.userId ?? null,
        state.purpose,
        state.scopes ?? null,
        state.stateHash,
        state.codeVerifier ?? null,
        state.expiresAt,
      ]
    );
    if (!result) throw new Error('Failed to issue OAuth state');
    return result;
  }

  async consume(
    stateHash: string,
    purpose: OAuthFlowPurpose,
    userId?: string | null
  ): Promise<OAuthState | null> {
    return this.db.queryOne<OAuthState>(
      `UPDATE oauth_states
          SET consumed_at = NOW()
        WHERE state_hash = $1
          AND purpose = $2
          AND consumed_at IS NULL
          AND expires_at > NOW()
          AND ($3::uuid IS NULL OR user_id = $3::uuid)
        RETURNING *`,
      [stateHash, purpose, userId ?? null]
    );
  }

  async purgeExpired(): Promise<number> {
    const rows = await this.db.query(
      `DELETE FROM oauth_states WHERE expires_at < NOW() - INTERVAL '1 hour' RETURNING id`
    );
    return rows.length;
  }
}
