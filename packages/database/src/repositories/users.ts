import { Queryable, IUserRepository } from '../interfaces';
import { User, Profile, RevokedPrincipal, RevokedToken } from '../types';

export class UserRepository implements IUserRepository {
  constructor(private db: Queryable) {}

  async create(email: string, passwordHash?: string): Promise<User> {
    const result = await this.db.queryOne<User>(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING *',
      [email, passwordHash]
    );
    if (!result) throw new Error('Failed to create user');
    return result;
  }

  async findById(id: string): Promise<User | null> {
    return this.db.queryOne<User>('SELECT * FROM users WHERE id = $1', [id]);
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.db.queryOne<User>('SELECT * FROM users WHERE email = $1', [email]);
  }

  async updateLastActive(id: string): Promise<void> {
    await this.db.query('UPDATE users SET last_active_at = NOW() WHERE id = $1', [id]);
  }

  async setEmail(id: string, email: string): Promise<void> {
    await this.db.query(
      `UPDATE users SET email = $2, email_verified = FALSE, updated_at = NOW() WHERE id = $1`,
      [id, email]
    );
  }

  async setPhone(id: string, phone: string): Promise<void> {
    await this.db.query(
      `UPDATE users SET phone = $2, phone_verified = FALSE, updated_at = NOW() WHERE id = $1`,
      [id, phone]
    );
  }

  async setEmailVerified(id: string, verified: boolean): Promise<void> {
    await this.db.query(
      `UPDATE users SET email_verified = $2, updated_at = NOW() WHERE id = $1`,
      [id, verified]
    );
  }

  async setPhoneVerified(id: string, verified: boolean): Promise<void> {
    await this.db.query(
      `UPDATE users SET phone_verified = $2, updated_at = NOW() WHERE id = $1`,
      [id, verified]
    );
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.db.query(
      `UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1`,
      [id, passwordHash]
    );
  }

  async revokePrincipal(id: string, revokedAt: Date = new Date()): Promise<void> {
    await this.db.query(
      `INSERT INTO revoked_principals (user_id, revoked_at) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE
       SET revoked_at = GREATEST(revoked_principals.revoked_at, EXCLUDED.revoked_at)`,
      [id, revokedAt]
    );
  }

  async listRevokedPrincipals(since: Date): Promise<RevokedPrincipal[]> {
    return this.db.query<RevokedPrincipal>(
      'SELECT user_id, revoked_at FROM revoked_principals WHERE revoked_at >= $1 ORDER BY revoked_at',
      [since]
    );
  }

  async purgeRevokedPrincipals(before: Date): Promise<number> {
    const rows = await this.db.query('DELETE FROM revoked_principals WHERE revoked_at < $1 RETURNING user_id', [
      before,
    ]);
    return rows.length;
  }

  async revokeToken(tokenId: string, userId: string, expiresAt: Date): Promise<void> {
    await this.db.query(
      `INSERT INTO revoked_tokens (token_id, user_id, expires_at) VALUES ($1, $2, $3)
       ON CONFLICT (token_id) DO NOTHING`,
      [tokenId, userId, expiresAt]
    );
  }

  async listRevokedTokens(notBefore: Date): Promise<RevokedToken[]> {
    return this.db.query<RevokedToken>(
      'SELECT token_id, user_id, expires_at FROM revoked_tokens WHERE expires_at >= $1 ORDER BY expires_at',
      [notBefore]
    );
  }

  async purgeRevokedTokens(before: Date): Promise<number> {
    const rows = await this.db.query('DELETE FROM revoked_tokens WHERE expires_at < $1 RETURNING token_id', [
      before,
    ]);
    return rows.length;
  }

  async delete(id: string): Promise<void> {
    await this.revokePrincipal(id);
    await this.db.query('DELETE FROM revoked_tokens WHERE user_id = $1', [id]);
    await this.db.query('DELETE FROM users WHERE id = $1', [id]);
  }

  async createProfile(userId: string, profile: Partial<Profile>): Promise<Profile> {
    const result = await this.db.queryOne<Profile>(
      `INSERT INTO profiles (user_id, full_name, profile_photo_url, country, timezone, preferred_language, output_language, date_format, time_format, use_case)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [
        userId,
        profile.full_name,
        profile.profile_photo_url,
        profile.country,
        profile.timezone,
        profile.preferred_language || 'en',
        profile.output_language || 'en',
        profile.date_format || 'YYYY-MM-DD',
        profile.time_format || '24h',
        profile.use_case
      ]
    );
    if (!result) throw new Error('Failed to create profile');
    return result;
  }

  async getProfile(userId: string): Promise<Profile | null> {
    return this.db.queryOne<Profile>('SELECT * FROM profiles WHERE user_id = $1', [userId]);
  }

  async updateProfile(userId: string, profile: Partial<Profile>): Promise<Profile> {
    const updateFields: string[] = [];
    const values: any[] = [];
    let paramIndex = 1;

    if (profile.full_name !== undefined) {
      updateFields.push(`full_name = $${paramIndex++}`);
      values.push(profile.full_name);
    }
    if (profile.country !== undefined) {
      updateFields.push(`country = $${paramIndex++}`);
      values.push(profile.country);
    }
    if (profile.timezone !== undefined) {
      updateFields.push(`timezone = $${paramIndex++}`);
      values.push(profile.timezone);
    }
    if (profile.preferred_language !== undefined) {
      updateFields.push(`preferred_language = $${paramIndex++}`);
      values.push(profile.preferred_language);
    }
    if (profile.output_language !== undefined) {
      updateFields.push(`output_language = $${paramIndex++}`);
      values.push(profile.output_language);
    }
    if (profile.date_format !== undefined) {
      updateFields.push(`date_format = $${paramIndex++}`);
      values.push(profile.date_format);
    }
    if (profile.time_format !== undefined) {
      updateFields.push(`time_format = $${paramIndex++}`);
      values.push(profile.time_format);
    }
    if (profile.profile_photo_url !== undefined) {
      updateFields.push(`profile_photo_url = $${paramIndex++}`);
      values.push(profile.profile_photo_url);
    }
    if (profile.use_case !== undefined) {
      updateFields.push(`use_case = $${paramIndex++}`);
      values.push(profile.use_case);
    }

    if (updateFields.length === 0) {
      return this.getProfile(userId) as Promise<Profile>;
    }

    values.push(userId);

    const result = await this.db.queryOne<Profile>(
      `UPDATE profiles 
       SET ${updateFields.join(', ')}
       WHERE user_id = $${paramIndex}
       RETURNING *`,
      values
    );
    if (!result) throw new Error('Failed to update profile');
    return result;
  }
}
