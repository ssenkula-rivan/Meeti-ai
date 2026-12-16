import { Pool, PoolConfig } from 'pg';
import { IDatabase } from './interfaces';

export interface DatabaseConfig extends PoolConfig {
  statementTimeoutMs?: number;
}

export class Database implements IDatabase {
  private pool: Pool;

  constructor(config: DatabaseConfig) {
    const { statementTimeoutMs, ...poolConfig } = config;

    this.pool = new Pool({
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
      ...poolConfig,
    });

    this.pool.on('error', (err) => {
      console.error('[db] idle pool client error (recovered):', err?.message || err);
    });

    if (statementTimeoutMs && statementTimeoutMs > 0) {
      const ms = Math.trunc(statementTimeoutMs);
      this.pool.on('connect', (client) => {
        client.query(`SET statement_timeout = ${ms}`, (err) => {
          if (err) console.error('[db] failed to set statement_timeout:', err.message);
        });
      });
    }
  }

  async query<T = any>(text: string, params?: any[]): Promise<T[]> {
    const result = await this.pool.query(text, params);
    return result.rows;
  }

  async queryOne<T = any>(text: string, params?: any[]): Promise<T | null> {
    const rows = await this.query<T>(text, params);
    return rows[0] || null;
  }

  async transaction<T>(callback: (client: any) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  poolStats(): { total: number; idle: number; waiting: number } {
    return {
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
    };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export * from './interfaces';
export * from './repositories';
export * from './types';

