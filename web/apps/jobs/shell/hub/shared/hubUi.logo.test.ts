import { describe, expect, it } from 'vitest';
import { companyLogoSrc, resolveJobLogo } from './hubUi';

describe('company logo sources', () => {
  it('does not present generated local artwork as an official company logo', () => {
    expect(resolveJobLogo('', 'stripe')).toBeUndefined();
    expect(resolveJobLogo(undefined, 'figma')).toBeUndefined();
  });

  it('accepts real HTTP and raster data images while rejecting SVG data markup', () => {
    expect(companyLogoSrc('https://cdn.example.com/logo.png')).toBe(
      'https://cdn.example.com/logo.png',
    );
    expect(companyLogoSrc('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(companyLogoSrc('data:image/svg+xml,<svg onload="alert(1)"/>')).toBeUndefined();
    // Feed placeholders fall back to the initials tile instead of a broken image.
    expect(companyLogoSrc('thumbnail_url')).toBeUndefined();
  });
});
