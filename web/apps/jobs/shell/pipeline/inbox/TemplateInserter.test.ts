import { describe, expect, it } from 'vitest';
import { recipientFirstName } from './TemplateInserter';

describe('recipientFirstName', () => {
  it('greets a person by first name only when the address is theirs', () => {
    expect(recipientFirstName('Priya Shah', 'priya@acme.test')).toBe('Priya');
    expect(recipientFirstName('Dana Lee', 'dana.lee@umbrella.test')).toBe('Dana');
    expect(recipientFirstName('Hooli Assessments', 'assess@hooli.test')).toBe('');
    expect(recipientFirstName('', 'priya@acme.test')).toBe('');
    expect(recipientFirstName('Priya Shah', 'pshah@acme.test')).toBe('');
  });
});
