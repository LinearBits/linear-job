import { describe, expect, it } from 'vitest';
import {
  describeLink,
  linkIdentity,
  parseApplicationNotes,
  type NoteToken,
} from './applicationNotes';

const LINKEDIN_NOTES = [
  'Original LinkedIn post: https://www.linkedin.com/jobs/view/4489121826/',
  'Verified on November 17, 2026. Applied through LinkedIn Easy Apply using Ahmed_Abdelmaaboud_Resume_v3 (1).pdf',
  '',
  'Java Developer - Trading Systems — Selby Jennings',
  'Location: New York, NY',
  'Build low-latency order routing in Java 21. Pay $180,000 - $220,000 a year.',
].join('\n');

const text = (tokens: NoteToken[]) =>
  tokens
    .map((token) =>
      token.type === 'link'
        ? `[${token.link.label}]`
        : token.type === 'email'
          ? `<${token.address}>`
          : token.type === 'file'
            ? `{${token.name}}`
            : token.type === 'label'
              ? `${token.text}: `
              : token.text,
    )
    .join('');

describe('parseApplicationNotes', () => {
  it('lifts a labelled link, the channel, the résumé and the pay out of the prose', () => {
    const parsed = parseApplicationNotes(LINKEDIN_NOTES, {
      title: 'Java Developer - Trading Systems',
      company: 'Selby Jennings',
      listingUrls: ['https://www.linkedin.com/jobs/view/4489121826?trk=public_jobs'],
    });

    expect(parsed.links).toEqual([
      expect.objectContaining({
        label: 'Original LinkedIn post',
        site: 'LinkedIn',
        kind: 'posting',
        host: 'linkedin.com',
        path: '/jobs/view/4489121826',
        listing: true,
      }),
    ]);
    const facts = Object.fromEntries(parsed.facts.map((fact) => [fact.key, fact.value]));
    expect(facts).toMatchObject({
      verified: 'November 17, 2026',
      channel: 'LinkedIn Easy Apply',
      resume: 'Ahmed_Abdelmaaboud_Resume_v3 (1).pdf',
      location: 'New York, NY',
      salary: '$180,000 - $220,000 a year',
    });
    // The link line, the heading echo and the location line are now shown elsewhere.
    expect(parsed.liftedLines).toBe(3);
    expect(parsed.blocks.map((block) => block.lines.map((line) => text(line.tokens)))).toEqual([
      [
        'Verified on November 17, 2026. Applied through LinkedIn Easy Apply using {Ahmed_Abdelmaaboud_Resume_v3 (1).pdf}',
      ],
      ['Build low-latency order routing in Java 21. Pay $180,000 - $220,000 a year.'],
    ]);
  });

  it('keeps a link inside a sentence as a named chip', () => {
    const parsed = parseApplicationNotes(
      'Prep doc: https://docs.google.com/document/d/abc/edit\nCall Jane (jane@acme.io) on https://zoom.us/j/123.',
    );
    expect(parsed.links.map((link) => [link.label, link.kind])).toEqual([
      ['Prep doc', 'document'],
      ['Zoom meeting', 'meeting'],
    ]);
    expect(text(parsed.blocks[0]!.lines[0]!.tokens)).toBe(
      'Call Jane (<jane@acme.io>) on [Zoom meeting].',
    );
    expect(parsed.facts).toContainEqual({ key: 'email', label: 'Email', value: 'jane@acme.io' });
  });

  it('reads attached credentials and dated entries', () => {
    const parsed = parseApplicationNotes(
      [
        'Verified credential: Track mastery · Arrays — https://linearbits.com/verify/abc-123',
        '',
        'Nov 17, 2026, 10:11 AM — Recruiter screen booked',
        '- Ask about on-call',
      ].join('\n'),
    );
    expect(parsed.links[0]).toMatchObject({ kind: 'credential', label: 'Track mastery · Arrays' });
    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.blocks[0]!.at).toBe(new Date('Nov 17, 2026 10:11 AM').toISOString());
    expect(parsed.blocks[0]!.lines.map((line) => [text(line.tokens), line.bullet])).toEqual([
      ['Recruiter screen booked', false],
      ['Ask about on-call', true],
    ]);
  });

  it('lifts a bulleted link and splits a contact from their address', () => {
    const parsed = parseApplicationNotes(
      '- Prep doc: https://docs.google.com/document/d/abc/edit\nRecruiter: Dana Whitfield (dana@acme.io)',
    );
    expect(parsed.links.map((link) => link.label)).toEqual(['Prep doc']);
    expect(parsed.facts).toEqual([
      { key: 'email', label: 'Email', value: 'dana@acme.io' },
      { key: 'contact', label: 'Recruiter', value: 'Dana Whitfield' },
    ]);
    expect(parsed.blocks).toEqual([]);
  });

  it('names a link from the words before it and keeps the sentence as prose', () => {
    const parsed = parseApplicationNotes(
      'Salary target: ask for 230k. Portal: https://acme.wd3.myworkdayjobs.com/careers/job/123',
    );
    expect(parsed.links).toEqual([
      expect.objectContaining({ label: 'Portal', siteLabel: 'Workday posting', kind: 'posting' }),
    ]);
    expect(text(parsed.blocks[0]!.lines[0]!.tokens)).toBe(
      'Salary target: ask for 230k. Portal: [Portal]',
    );
  });

  it('does not read a date as the channel or a year as pay', () => {
    const parsed = parseApplicationNotes(
      'Applied on Nov 3 with a referral. Team grew 40% since 2024.',
    );
    expect(parsed.facts).toEqual([]);
  });

  it('lists the tracked listing even when the notes never mention it', () => {
    const parsed = parseApplicationNotes('', {
      listingUrls: ['https://boards.greenhouse.io/acme/jobs/42', 'javascript:alert(1)'],
    });
    expect(parsed.links).toEqual([
      expect.objectContaining({ label: 'Greenhouse posting', kind: 'posting', listing: true }),
    ]);
    expect(parsed.blocks).toEqual([]);
  });
});

describe('describeLink', () => {
  it('trims sentence punctuation and ignores unsafe schemes', () => {
    expect(linkIdentity('https://www.linkedin.com/jobs/view/1/?utm_source=x')).toBe(
      'linkedin.com/jobs/view/1',
    );
    expect(describeLink('ftp://example.com/file')).toBeNull();
    expect(describeLink('www.example.com/careers')).toMatchObject({
      href: 'https://www.example.com/careers',
      label: 'example.com',
      kind: 'link',
    });
  });
});
