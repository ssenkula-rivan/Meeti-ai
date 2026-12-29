import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const pkg = join(process.cwd(), 'packages', 'database');
const baseline = readFileSync(join(pkg, 'schema.sql'), 'utf8');
const upgrade = readFileSync(join(pkg, 'migrations', '012_revoked_principals.sql'), 'utf8');
const credentialBaseline = baseline;
const credentialUpgrade = readFileSync(join(pkg, 'migrations', '013_revoked_tokens.sql'), 'utf8');

const sources: Record<string, string> = { baseline, upgrade };

describe('revoked_principals schema', () => {
  it('exists in the fresh install and in the upgrade so no deployment lacks it', () => {
    for (const [label, sql] of Object.entries(sources)) {
      expect(sql, `${label} has no tombstone table`).toMatch(
        /CREATE TABLE IF NOT EXISTS revoked_principals/
      );
      expect(sql, `${label} cannot look up a tombstone by age`).toMatch(
        /idx_revoked_principals_revoked_at ON revoked_principals\(revoked_at\)/
      );
    }
  });

  it('has no foreign key back to users, so the tombstone outlives the account', () => {
    for (const [label, sql] of Object.entries(sources)) {
      const block = /CREATE TABLE IF NOT EXISTS revoked_principals \(([\s\S]*?)\);/.exec(sql);
      expect(block, `${label} is missing the tombstone definition`).not.toBeNull();
      expect(block![1]).not.toMatch(/REFERENCES/i);
      expect(block![1]).toMatch(/user_id UUID PRIMARY KEY/);
    }
  });

  it('refuses every deletion path by recording the tombstone in the database itself', () => {
    for (const [label, sql] of Object.entries(sources)) {
      expect(sql, `${label} has no deletion trigger`).toMatch(/BEFORE DELETE ON users/);
      expect(sql, `${label} does not name the trigger`).toMatch(
        /CREATE TRIGGER users_revoked_principal/
      );
      expect(sql, `${label} does not stamp the moment of deletion`).toMatch(
        /INSERT INTO revoked_principals \(user_id, revoked_at\)/
      );
    }
  });

  it('can only move the cutoff forward, so a repeat delete cannot revive a session', () => {
    for (const [label, sql] of Object.entries(sources)) {
      expect(sql, `${label} can lower the cutoff`).toMatch(
        /GREATEST\(revoked_principals\.revoked_at, EXCLUDED\.revoked_at\)/
      );
    }
  });
});

describe('revoked_tokens schema', () => {
  const credentialSources: Record<string, string> = {
    baseline: credentialBaseline,
    upgrade: credentialUpgrade,
  };

  it('exists in the fresh install and in the upgrade so no deployment lacks a signed out record', () => {
    for (const [label, sql] of Object.entries(credentialSources)) {
      expect(sql, `${label} cannot remember a signed out credential`).toMatch(
        /CREATE TABLE IF NOT EXISTS revoked_tokens/
      );
      expect(sql, `${label} cannot find a credential by id`).toMatch(/token_id TEXT PRIMARY KEY/);
      expect(sql, `${label} cannot sweep closed credentials by age`).toMatch(
        /idx_revoked_tokens_expires_at ON revoked_tokens\(expires_at\)/
      );
    }
  });

  it('keeps the credential id as text so an odd claim cannot fail the logout write', () => {
    for (const [label, sql] of Object.entries(credentialSources)) {
      const block = /CREATE TABLE IF NOT EXISTS revoked_tokens \(([\s\S]*?)\);/.exec(sql);
      expect(block, `${label} is missing the credential table definition`).not.toBeNull();
      expect(block![1], `${label} could reject a credential id it cannot parse`).toMatch(/token_id TEXT PRIMARY KEY/);
      expect(block![1], `${label} could write a row that never dies`).toMatch(/expires_at TIMESTAMPTZ NOT NULL/);
    }
  });

  it('is allowed to outlive the account row, so closing a session cannot fail on a vanished user', () => {
    for (const [label, sql] of Object.entries(credentialSources)) {
      const block = /CREATE TABLE IF NOT EXISTS revoked_tokens \(([\s\S]*?)\);/.exec(sql);
      expect(block![1], `${label} couples the closure to a row that may already be gone`).not.toMatch(/REFERENCES/i);
    }
  });
});
