import { describe, expect, it } from 'vitest';
import { errorMessage } from './errorMessage';

describe('errorMessage', () => {
  it('shows an error’s own message', () => {
    expect(errorMessage(new Error('Network is down'), 'Fallback')).toBe('Network is down');
  });

  it('falls back for blank messages and values that are not errors', () => {
    expect(errorMessage(new Error(''), 'Fallback')).toBe('Fallback');
    expect(errorMessage('boom', 'Fallback')).toBe('Fallback');
    expect(errorMessage(undefined, 'Fallback')).toBe('Fallback');
  });
});
