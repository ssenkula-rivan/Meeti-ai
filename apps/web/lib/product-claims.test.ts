import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const apiPlans = readFileSync(fileURLToPath(new URL('../../api/src/config/plans.ts', import.meta.url)), 'utf8');
const apiAuth = readFileSync(fileURLToPath(new URL('../../api/src/routes/auth.ts', import.meta.url)), 'utf8');

const publicPages = {
  pricing: readFileSync(`${webRoot}app/pricing/page.tsx`, 'utf8'),
  privacy: readFileSync(`${webRoot}app/privacy/page.tsx`, 'utf8'),
  security: readFileSync(`${webRoot}app/security/page.tsx`, 'utf8'),
  terms: readFileSync(`${webRoot}app/terms/page.tsx`, 'utf8'),
  landing: readFileSync(`${webRoot}components/landing/pricing.tsx`, 'utf8'),
};

const forbidden = [
  { label: 'object storage claim', pattern: /Amazon S3|S3 bucket/i },
  { label: 'single sign-on claim', pattern: /\bSSO\b|\bSAML\b|single sign-on/i },
  { label: 'admin dashboard claim', pattern: /Admin dashboard/i },
];

describe('public product claims', () => {
  it('never advertises a capability the server does not ship', () => {
    for (const [page, source] of Object.entries(publicPages)) {
      for (const claim of forbidden) {
        expect(
          claim.pattern.test(source),
          `${page} still advertises ${claim.label}`,
        ).toBe(false);
      }
    }
  });

  it('states where recordings actually live', () => {
    expect(publicPages.security).toMatch(/attached storage volume/);
    expect(publicPages.privacy).toMatch(/own storage volume/);
  });

  it('keeps the missing at-rest encryption disclosure', () => {
    expect(publicPages.security).toMatch(/Encryption of data at rest is not yet enabled/);
    expect(publicPages.privacy).toMatch(/at rest[\s\S]{0,120}is not yet enforced/);
  });

  it('promises a deletion confirmation every account can actually complete', () => {
    expect(publicPages.privacy).toMatch(/no password/);
    expect(apiAuth).toMatch(/router\.post\('\/account\/delete-code'/);
    expect(apiAuth).not.toMatch(/Contact support to delete/);
  });

  it('sells only the tiers the api can provision', () => {
    const planIds = [...apiPlans.replace(/\r/g, '').matchAll(/^  \w+: \{\n    id: '[^']+',\n    name: '([^']+)'/gm)].map((match) => match[1]);
    expect(planIds.length).toBeGreaterThan(0);

    const advertised = (source: string) =>
      [...source.matchAll(/name: '([A-Z][a-z]+)'/g)].map((match) => match[1]);

    expect(advertised(publicPages.landing)).toEqual(planIds);
    expect(advertised(publicPages.pricing).every((name) => planIds.includes(name))).toBe(true);
  });
});
