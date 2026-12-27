import { describe, expect, it } from 'vitest';
import { EMPTY_PROFILE } from '@jobs/shell/apply/templates/writingContext';
import { MAX_SIGNATURE_LENGTH } from './mailActionsApi';
import { appendSignature, nameFromSignature, signatureFromProfile } from './mailSignature';

describe('signatureFromProfile', () => {
  it('puts the name first, then phone and short links', () => {
    expect(
      signatureFromProfile({
        ...EMPTY_PROFILE,
        name: 'Priya Shah',
        phone: '+1 555 010 0199',
        linkedin: 'https://www.linkedin.com/in/priya/',
        portfolio: 'https://priya.example.com',
      }),
    ).toBe('Priya Shah\n+1 555 010 0199 · linkedin.com/in/priya · priya.example.com');
  });

  it('needs a name, and never runs past what the server keeps', () => {
    expect(signatureFromProfile({ ...EMPTY_PROFILE, phone: '+1 555 010 0199' })).toBe('');
    const long = signatureFromProfile({
      ...EMPTY_PROFILE,
      name: 'Priya Shah',
      portfolio: `https://example.com/${'x'.repeat(MAX_SIGNATURE_LENGTH)}`,
    });
    expect(long).toBe('Priya Shah');
  });
});

describe('nameFromSignature', () => {
  it('finds the name, and does not mistake a link or a sentence for one', () => {
    expect(nameFromSignature('Zoë O’Neil\n+1 555 010 0199')).toBe('Zoë O’Neil');
    expect(nameFromSignature('Kind regards,\nAhmed Amer')).toBe('Ahmed Amer');
    expect(nameFromSignature('example.com/priya')).toBe('');
    expect(nameFromSignature('Sent from my phone')).toBe('');
    expect(nameFromSignature('Example.com')).toBe('');
    expect(nameFromSignature('أحمد عامر')).toBe('أحمد عامر');
    expect(nameFromSignature('')).toBe('');
  });
});

describe('appendSignature', () => {
  it('adds the signature once', () => {
    expect(appendSignature('Hi.', 'Ahmed')).toBe('Hi.\n\nAhmed');
    expect(appendSignature('Hi.\n\nAhmed', 'Ahmed')).toBe('Hi.\n\nAhmed');
    expect(appendSignature('Hi.', '  ')).toBe('Hi.');
  });

  it('signs a template once, under its own closing', () => {
    const body = 'Hi Sam,\n\nTuesday works.\n\nBest,\nAhmed Amer';
    expect(appendSignature(body, 'Ahmed Amer\n+1 555 010 0199')).toBe(
      'Hi Sam,\n\nTuesday works.\n\nBest,\nAhmed Amer\n+1 555 010 0199',
    );
  });

  it('lets a signature bring its own closing', () => {
    const body = 'Hi Sam,\n\nTuesday works.\n\nBest,\nAhmed Amer';
    expect(appendSignature(body, 'Kind regards,\nAhmed Amer')).toBe(
      'Hi Sam,\n\nTuesday works.\n\nKind regards,\nAhmed Amer',
    );
  });

  it('keeps a last line that is not the name', () => {
    expect(appendSignature('Hi Sam,\n\nSee you Monday', 'Ahmed Amer')).toBe(
      'Hi Sam,\n\nSee you Monday\n\nAhmed Amer',
    );
  });
});
