import { describe, expect, it } from 'vitest';
import { normalizeWebsite, validateCompanyName, validateWebsite } from './OrganizationOnboarding';

describe('company website input', () => {
  it('adds https:// to a bare domain and keeps explicit schemes', () => {
    expect(normalizeWebsite(' acme.com ')).toBe('https://acme.com');
    expect(normalizeWebsite('http://acme.com')).toBe('http://acme.com');
    expect(normalizeWebsite('')).toBe('');
  });

  it('accepts a bare domain but still rejects non-web schemes and dotless hosts', () => {
    expect(validateWebsite('acme.com')).toBe('');
    expect(validateWebsite('ftp://acme.com')).toMatch(/http/);
    expect(validateWebsite('localhost')).toMatch(/valid website/);
  });
});

describe('company name input', () => {
  it('counts characters, so a short name in any script is accepted', () => {
    expect(validateCompanyName('株式')).toBe('');
    expect(validateCompanyName('A')).toMatch(/at least 2/);
    expect(validateCompanyName('  ')).toMatch(/Enter your company name/);
    expect(validateCompanyName('会'.repeat(160))).toBe('');
    expect(validateCompanyName('会'.repeat(161))).toMatch(/under 160/);
  });
});
