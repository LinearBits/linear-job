import { describe, expect, it } from 'vitest';
import { APPLICATION_STATUSES } from '../../hub/applications/pipelineMeta';
import { answerStarters, coverStarters } from '../starterTemplates';
import {
  TEMPLATE_FAMILIES,
  allJobTemplates,
  fillTemplateText,
  searchJobTemplates,
  templatesForStage,
  wordCount,
} from './jobTemplates';
import { MAILTO_MAX_LENGTH, mailtoLink } from './mailtoLink';

const KNOWN_TOKENS = new Set(['role', 'company', 'contact', 'myName']);

describe('job template library', () => {
  const library = allJobTemplates();

  it('has unique ids and a template in every family', () => {
    expect(new Set(library.map((t) => t.id)).size).toBe(library.length);
    for (const family of TEMPLATE_FAMILIES) {
      expect(library.some((t) => t.family === family.id)).toBe(true);
    }
  });

  it('carries every cover-letter and answer sample', () => {
    expect(library.filter((t) => t.family === 'cover_letter')).toHaveLength(coverStarters.length);
    expect(library.filter((t) => t.family === 'answer')).toHaveLength(answerStarters.length);
  });

  it('uses only known tokens and never nests a token inside a field', () => {
    for (const template of library) {
      const text = `${template.subject ?? ''}\n${template.body}`;
      for (const [, key] of text.matchAll(/\{\{(\w+)\}\}/g)) {
        expect(KNOWN_TOKENS.has(key!), `${template.id} uses {{${key}}}`).toBe(true);
      }
      expect(/\[\[[^\]]*\{\{/.test(text), `${template.id} nests a token`).toBe(false);
    }
  });

  it('fits declared length limits once filled with typical values', () => {
    for (const template of library.filter((t) => t.limit !== undefined)) {
      const filled = fillTemplateText(template.body, {
        role: 'Senior Backend Engineer',
        company: 'Acme Robotics',
        contact: 'Jordan',
      });
      expect(filled.length, template.id).toBeLessThanOrEqual(template.limit!);
    }
  });

  it('suggests messages for every tracker stage except withdrawn', () => {
    for (const status of APPLICATION_STATUSES) {
      const suggested = templatesForStage(status);
      if (status === 'withdrawn') continue;
      expect(suggested.length, status).toBeGreaterThan(0);
      expect(suggested.every((t) => t.family !== 'cover_letter' && t.family !== 'answer')).toBe(
        true,
      );
    }
    expect(templatesForStage('offer')[0]!.family).toBe('offer');
    expect(templatesForStage('interviewing')[0]!.family).toBe('interview');
    expect(templatesForStage('offer').map((t) => t.id)).toContain('offer/negotiate-base');
    expect(templatesForStage('accepted').map((t) => t.id)).toEqual(['offer/accept']);
    expect(templatesForStage('rejected').map((t) => t.id)).toContain('follow-up/feedback-request');
  });
});

describe('fillTemplateText', () => {
  it('fills known tokens and turns missing ones into fields to finish', () => {
    expect(
      fillTemplateText('Hi {{contact}}, re {{role}} at {{company}} — {{myName}} {{other}}', {
        role: 'Data Engineer',
        company: '  ',
        myName: 'Sam Lee',
      }),
    ).toBe('Hi [[first name]], re Data Engineer at [[company]] — Sam Lee {{other}}');
  });

  it('removes the literal name field from cover-letter samples', () => {
    const cover = allJobTemplates().find((template) => template.id === 'cover/concise')!;
    expect(cover.body).not.toContain('[[your name]]');
    expect(fillTemplateText(cover.body, { myName: 'Ana Ruiz' })).toMatch(/Ana Ruiz$/);
  });
});

describe('template helpers', () => {
  it('searches titles, subjects, and bodies', () => {
    const hits = searchJobTemplates(allJobTemplates(), 'competing offer').map((t) => t.id);
    expect(hits).toContain('offer/negotiate-competing');
    expect(searchJobTemplates(allJobTemplates(), '   ')).toHaveLength(allJobTemplates().length);
  });

  it('counts words', () => {
    expect(wordCount('  one two\nthree  ')).toBe(3);
    expect(wordCount('')).toBe(0);
  });

  it('shortens a long body to fit the mailto limit and says so', () => {
    const body = 'Ünïcode line\n'.repeat(400);
    const short = mailtoLink({ subject: 'Hi', body: 'Short' });
    expect(short.truncated).toBe(false);
    const long = mailtoLink({ to: 'a@b.co', subject: 'Hi', body });
    expect(long.truncated).toBe(true);
    expect(long.href.length).toBeLessThanOrEqual(MAILTO_MAX_LENGTH);
    expect(decodeURIComponent(long.href.split('body=')[1]!)).toMatch(/…$/);
  });

  it('builds a mailto link with encoded spaces and no injected headers', () => {
    const href = mailtoLink({
      to: 'a@b.co?cc=x',
      subject: 'Hi there',
      body: 'Line 1\nLine 2',
    }).href;
    expect(href.startsWith('mailto:a@b.cocc=x?')).toBe(true);
    expect(href).toContain('subject=Hi%20there');
    expect(href).toContain('body=Line%201%0ALine%202');
  });
});
