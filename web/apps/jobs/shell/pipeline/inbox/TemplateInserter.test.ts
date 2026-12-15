import { describe, expect, it } from 'vitest';
import { fillTemplate, recipientFirstName, unfilledPlaceholders } from './TemplateInserter';

describe('template helpers', () => {
  it('greets a person by first name only when the address is theirs', () => {
    expect(recipientFirstName('Priya Shah', 'priya@acme.test')).toBe('Priya');
    expect(recipientFirstName('Dana Lee', 'dana.lee@umbrella.test')).toBe('Dana');
    expect(recipientFirstName('Hooli Assessments', 'assess@hooli.test')).toBe('');
    expect(recipientFirstName('', 'priya@acme.test')).toBe('');
    expect(recipientFirstName('Priya Shah', 'pshah@acme.test')).toBe('');
  });

  it('fills the names it knows and leaves the rest', () => {
    const body = 'Hi [Name],\nOn [Date & Time with Time Zone].\n[My Name]';
    expect(fillTemplate(body, { recipient: 'Priya', sender: 'Ahmed Amer' })).toBe(
      'Hi Priya,\nOn [Date & Time with Time Zone].\nAhmed Amer',
    );
    expect(fillTemplate(body, {})).toBe(body);
  });

  it('lists the placeholders still in a draft', () => {
    expect(
      unfilledPlaceholders(
        'Hi [Name], free [Available Dates & Times]. [Name] again. See [here](x) and [1].',
      ),
    ).toEqual(['[Name]', '[Available Dates & Times]']);
    expect(unfilledPlaceholders('Hi Priya, all set.')).toEqual([]);
  });
});
