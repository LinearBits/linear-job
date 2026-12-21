/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import { PublicResumeView } from './PublicResumePage';

const api = vi.hoisted(() => ({ fetchSharedResume: vi.fn() }));
vi.mock('./resumeShareApi', () => api);
const copyText = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@linearbits/shared/browser/clipboard', () => ({ copyText }));

const MAPPING: ResumeMapping = {
  contact: {
    name: 'Ada King',
    headline: 'Platform Engineer',
    email: 'ada@example.test',
    phone: '+44 20 7946 0000',
    location: 'London',
    links: ['github.com/ada', 'javascript:alert(1)'],
  },
  summary: 'Moved billing onto Temporal.',
  skills: [{ name: 'Temporal', category: 'Tools', tags: [], weight: 1 }],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
  glossary: [
    {
      term: 'Temporal',
      what: 'Runs long workflows that survive crashes.',
      ask: ['How did you version a running workflow?'],
    },
  ],
};

async function open(mapping: ResumeMapping = MAPPING) {
  api.fetchSharedResume.mockResolvedValue({
    title: 'Main résumé',
    mapping,
    updatedAt: '2026-11-15T00:00:00Z',
  });
  render(<PublicResumeView slug="ada-king-abc123def4" preview={false} />);
  return screen.findByRole('heading', { level: 1 });
}

describe('PublicResumeView', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('opens with the person: name, headline, place and ways to reach them', async () => {
    const heading = await open();
    expect(heading.textContent).toBe('Ada King');
    const header = heading.closest('header')!;
    expect(header.textContent).toContain('Platform Engineer');
    expect(header.textContent).toContain('London');
    expect(within(header).getByRole('link', { name: 'Email' }).getAttribute('href')).toBe(
      'mailto:ada@example.test',
    );
    const resume = document.querySelector<HTMLElement>('.resume-template__header')!;
    const links = within(resume)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(links).toEqual([
      'mailto:ada@example.test',
      'tel:+442079460000',
      'https://github.com/ada',
    ]);
    expect(resume.textContent).toContain('javascript:alert(1)');
  });

  it('explains a term with questions for the person reading it', async () => {
    await open();
    const mark = document.querySelector<HTMLElement>('[data-entity-key="Temporal"]')!;
    fireEvent.click(mark);
    const card = await screen.findByRole('dialog', { name: 'About Temporal' });
    expect(card.textContent).toContain('Runs long workflows');
    expect(card.textContent).toContain('How did you version a running workflow?');
  });

  it('marks no job title, since nothing here explains one', async () => {
    await open({
      ...MAPPING,
      experience: [
        {
          company: 'Acme',
          role: 'Staff Engineer',
          start: '2020',
          end: '2024',
          bullets: [{ text: 'Ran Temporal in production.', tags: [] }],
        },
      ],
    });
    expect(screen.getByText('Staff Engineer')).toBeTruthy();
    expect(document.querySelector('[data-entity="title"]')).toBeNull();
    expect(document.querySelectorAll('[data-entity-key="Temporal"]').length).toBeGreaterThan(1);
  });

  it('copies the address without the owner’s preview flag, and prints', async () => {
    const original = window.location.href;
    window.history.replaceState(null, '', '/jobs/r/ada-king-abc123def4?preview=1');
    const print = vi.fn();
    vi.stubGlobal('print', print);
    try {
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      expect(await screen.findByRole('button', { name: 'Link copied' })).toBeTruthy();
      expect(copyText).toHaveBeenCalledWith(`${window.location.origin}/jobs/r/ada-king-abc123def4`);
      fireEvent.click(screen.getByRole('button', { name: 'Print or save PDF' }));
      expect(print).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      window.history.replaceState(null, '', original);
    }
  });

  it('leaves out the ways to reach someone they did not give', async () => {
    const heading = await open({
      ...MAPPING,
      contact: { name: 'Ada King', email: '', phone: '', location: '', links: [] },
    });
    expect(within(heading.closest('header')!).queryByRole('link')).toBeNull();
  });
});
