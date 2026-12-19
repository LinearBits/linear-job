import { describe, expect, it, vi } from 'vitest';
import {
  fromJobsResumeMapping,
  saveParsedResumeToJobsLibrary,
  synthesizedResumeText,
  toJobsResumeMapping,
} from './jobsResumeBridge';
import type { ParsedResume } from './types';

vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  getResumeAiRoute: async () => ({ ok: true, data: { available: false, source: 'none' } }),
}));

const sampleParsed: ParsedResume = {
  name: 'Ada Lovelace',
  headline: 'Principal Distributed Systems Engineer',
  email: 'ada@linearbits.com',
  phone: '+1 555-0100',
  location: 'Chicago, IL',
  links: ['https://github.com/ada'],
  summary: 'Built fault-tolerant analytical engines and real-time data pipelines.',
  skills: ['Go', 'TypeScript', 'PostgreSQL'],
  experience: [
    {
      role: 'Staff Engineer',
      company: 'LinearBits',
      location: 'Remote',
      startDate: '2023-01',
      endDate: '',
      current: true,
      highlights: ['Unified Pad and ERP onto a single PostgreSQL 18 cluster.'],
    },
  ],
  education: [
    {
      institution: 'University of London',
      degree: 'B.S.',
      field: 'Mathematics',
      startDate: '2015',
      endDate: '2019',
    },
  ],
  projects: [
    {
      name: 'Analytical Engine',
      description: 'Symbolic execution runtime.',
      technologies: ['Go', 'WASM'],
      link: 'https://linearbits.com/engine',
    },
  ],
  certifications: ['CKA — Cloud Native Computing Foundation'],
  languages: ['English', 'French'],
};

describe('jobsResumeBridge', () => {
  it('saves a new parsed résumé directly via /api/resumes/drafts without wasting LLM tokens', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'res-draft-1', title: 'New' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    try {
      const saved = await saveParsedResumeToJobsLibrary({ title: 'New', parsed: sampleParsed });
      expect(saved.id).toBe('res-draft-1');
      expect(request).toHaveBeenCalledTimes(1);
      const [url, init] = request.mock.calls[0]!;
      expect(String(url)).toContain('/api/resumes/drafts');
      expect(init?.method).toBe('POST');
    } finally {
      request.mockRestore();
    }
  });

  it('converts a ParsedResume to a Linear Jobs ResumeMapping and back losslessly', () => {
    const mapping = toJobsResumeMapping(sampleParsed);
    expect(mapping.contact.name).toBe('Ada Lovelace');
    expect(mapping.contact.headline).toBe('Principal Distributed Systems Engineer');
    expect(mapping.skills.map((s) => s.name)).toEqual(['Go', 'TypeScript', 'PostgreSQL']);
    expect(mapping.experience[0]?.company).toBe('LinearBits');
    expect(mapping.experience[0]?.bullets[0]?.text).toBe(
      'Unified Pad and ERP onto a single PostgreSQL 18 cluster.',
    );

    const roundTrip = fromJobsResumeMapping(mapping);
    expect(roundTrip.parsed.name).toBe('Ada Lovelace');
    expect(roundTrip.parsed.email).toBe('ada@linearbits.com');
    expect(roundTrip.parsed.skills).toEqual(['Go', 'TypeScript', 'PostgreSQL']);
    expect(roundTrip.parsed.experience[0]?.company).toBe('LinearBits');
    expect(roundTrip.parsed.education[0]?.institution).toBe('University of London');
    expect(roundTrip.plainText).toContain('Ada Lovelace');
    expect(roundTrip.plainText).toContain('EXPERIENCE');
  });

  it('synthesizes readable plain text from a ParsedResume for parser re-analysis', () => {
    const text = synthesizedResumeText(sampleParsed);
    expect(text).toContain('Principal Distributed Systems Engineer');
    expect(text).toContain('PostgreSQL');
    expect(text).toContain('University of London');
  });
});
