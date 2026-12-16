import { describe, it, expect } from 'vitest';
import { validateOutboundUrl } from './url-guard';

describe('validateOutboundUrl (SSRF guard)', () => {
  describe('blocks dangerous and internal targets', () => {
    const blocked = [
      'http://169.254.169.254/latest/meta-data/iam/',
      'http://169.254.1.1',
      'http://127.0.0.1:3000/api',
      'http://localhost/webhook',
      'http://api.localhost/webhook',
      'http://10.0.0.5/internal',
      'http://172.16.0.1/internal',
      'http://172.31.255.255/internal',
      'http://192.168.1.1/admin',
      'http://0.0.0.0/',
      'http://100.64.0.1/',
      'http://198.18.0.1/',
      'http://224.0.0.1/',
      'http://255.255.255.255/',
      'http://metadata.google.internal/',
      'http://db.internal:5432/',
      'http://[::1]/',
      'http://[fd00::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:169.254.169.254]/',
      'file:///etc/passwd',
      'ftp://internal/secret',
      'gopher://127.0.0.1:6379/',
      'not a url',
    ];

    for (const url of blocked) {
      it(`blocks ${url}`, () => {
        expect(validateOutboundUrl(url)).toBeTypeOf('string');
      });
    }
  });

  describe('allows legitimate public endpoints', () => {
    const allowed = [
      'https://example.com/webhook',
      'https://hooks.slack.com/services/T00000/B00000/XXXX',
      'http://93.184.216.34/webhook',
      'https://[2606:4700:4700::1111]/webhook',
      'https://sub.domain.co.uk:8443/a/b?c=d#frag',
    ];

    for (const url of allowed) {
      it(`allows ${url}`, () => {
        expect(validateOutboundUrl(url)).toBeNull();
      });
    }
  });

  it('distinguishes 172.16 (private) from 172.15 (public)', () => {
    expect(validateOutboundUrl('http://172.15.0.1/')).toBeNull();
    expect(validateOutboundUrl('http://172.16.0.1/')).toBeTypeOf('string');
  });

  it('distinguishes 100.64 (CGNAT) from 100.63 (public)', () => {
    expect(validateOutboundUrl('http://100.63.0.1/')).toBeNull();
    expect(validateOutboundUrl('http://100.64.0.1/')).toBeTypeOf('string');
  });
});
