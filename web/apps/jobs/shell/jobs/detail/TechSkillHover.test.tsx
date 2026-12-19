// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const flags = vi.hoisted(() => ({ tech: true }));
const pull = vi.hoisted(() => vi.fn());

vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureFlag: (key: 'tech') => flags[key],
}));
vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: pull,
}));
vi.mock('@/store/workspace', () => ({
  useWorkspaceNavigation: () => ({ navigateToAppUrl: vi.fn() }),
  useOptionalWorkspaceNavigation: () => ({ navigateToAppUrl: vi.fn() }),
}));

import { setLiveTechSkills } from '@/content/techSkillsLive';
import { resetSkillVocabularyLoad } from '@jobs/shell/jobs/data/skillSpans';
import { highlightJobSkills, SkillChipMark, TechSkillHoverBody } from './TechSkillHover';

const JAVA = {
  id: 'java',
  name: 'Java',
  lexiconName: 'Java',
  kind: 'language' as const,
  categoryIds: ['language'],
  aliases: ['jvm'],
  summary: 'Enterprise JVM language.',
  reviewPoints: [{ point: 'Memory model', detail: 'Happens-before' }],
};

beforeEach(() => {
  pull.mockResolvedValue({ ok: false, status: 503, error: 'off' });
});

afterEach(() => {
  cleanup();
  setLiveTechSkills(null);
  resetSkillVocabularyLoad();
  flags.tech = true;
  pull.mockClear();
});

describe('highlightJobSkills', () => {
  it('wraps vocabulary skill mentions with data-entity marks', () => {
    const { container } = render(<p>{highlightJobSkills('Strong TypeScript and AWS skills')}</p>);
    const marks = container.querySelectorAll('[data-entity="skill"]');
    const keys = Array.from(marks).map((el) => el.getAttribute('data-entity-key'));
    expect(keys).toContain('TypeScript');
    expect(keys).toContain('AWS');
  });

  const keysIn = (text: string) =>
    Array.from(
      render(<p>{highlightJobSkills(text)}</p>).container.querySelectorAll('[data-entity="skill"]'),
    ).map((el) => el.getAttribute('data-entity-key'));

  it('marks skills only the encyclopedia knows once it is loaded', () => {
    expect(keysIn('Vector search on Pinecone')).toEqual([]);
    setLiveTechSkills({
      skills: [{ id: 'pinecone', name: 'Pinecone', kind: 'tool', categoryIds: [], summary: '' }],
      categories: [],
    });
    expect(keysIn('Vector search on Pinecone')).toEqual(['Pinecone']);
  });

  it('keeps a guarded skill on its own matcher, not the encyclopedia aliases', () => {
    setLiveTechSkills({ skills: [JAVA], categories: [] });
    expect(keysIn('Tuning the JVM garbage collector')).toEqual([]);
    expect(keysIn('Deep JavaScript experience')).toEqual(['JavaScript']);
  });
});

describe('SkillChipMark', () => {
  it('exposes the entity key and the encyclopedia name', () => {
    const { container } = render(<SkillChipMark name="graphql" />);
    const el = container.querySelector('[data-entity="skill"]') as HTMLElement;
    expect(el.dataset.entityKey).toBe('graphql');
    expect(screen.getByText('GraphQL')).toBeTruthy();
  });

  it('leads with the encyclopedia icon when asked', () => {
    const { container } = render(<SkillChipMark name="kubernetes" withIcon />);
    expect(container.querySelector('.tech-skill-icon')).toBeTruthy();
  });

  it('names a gap as missing for screen readers', () => {
    render(<SkillChipMark name="rust" missing />);
    expect(screen.getByLabelText('Rust (missing)')).toBeTruthy();
  });
});

describe('TechSkillHoverBody', () => {
  it('shows the skill summary, resume signals, interview Qs, and encyclopedia links when the flag is on', () => {
    setLiveTechSkills({
      skills: [
        {
          ...JAVA,
          resumeSignals: {
            canonicalCategory: 'Languages',
            typicalRoles: ['Backend Engineer'],
            expertiseLevels: [{ level: 'senior', signals: ['Tuned G1/ZGC pause times'] }],
            strongBulletPatterns: ['Cut p99 GC pause 70% tuning ZGC'],
            weakBulletFlags: ['Listed Java with no JVM or production scale'],
            verificationHints: ['Ask about happens-before'],
            atsAliases: ['jdk'],
          },
          interviewQuestions: [
            {
              id: 'java-q1',
              kind: 'concept',
              difficulty: 'core',
              question: 'Explain the Java Memory Model happens-before relation.',
              whyAsked: 'Tests concurrency grounding.',
              keyPoints: ['volatile', 'synchronized'],
              conciseAnswer: 'Defines visibility ordering across threads.',
              deepAnswer: 'Prevents instruction reordering across synchronization edges.',
              redFlags: ['Thinking volatile makes ++ atomic'],
              followUps: ['How does volatile differ from AtomicInteger?'],
              source: 'curated',
            },
          ],
        },
      ],
      categories: [],
    });
    render(<TechSkillHoverBody skillKey="Java" />);
    expect(screen.getByText('Enterprise JVM language.')).toBeTruthy();
    expect(screen.getByText('Memory model')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open in Encyclopedia/ }).getAttribute('href')).toBe(
      '/learn/tech/java',
    );
    expect(screen.getByRole('link', { name: /Practice Qs/ }).getAttribute('href')).toBe(
      '/learn/tech/java?tab=theory',
    );
    expect(screen.getByRole('tab', { name: /Resume Signals/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Interview & Pitfalls/ })).toBeTruthy();
  });

  it('shows Not in Encyclopedia yet for an unmatched skill while the flag is on', () => {
    setLiveTechSkills({ skills: [JAVA], categories: [] });
    render(<TechSkillHoverBody skillKey="ProprietaryFoo" />);
    expect(screen.getByText('Not in Encyclopedia yet')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('loads the encyclopedia once while the flag is on', () => {
    render(<TechSkillHoverBody skillKey="Go" />);
    render(<TechSkillHoverBody skillKey="Rust" />);
    expect(pull).toHaveBeenCalledTimes(1);
  });

  it('asks nothing and links nowhere while the encyclopedia is off', () => {
    flags.tech = false;
    setLiveTechSkills({ skills: [JAVA], categories: [] });
    render(<TechSkillHoverBody skillKey="Java" />);
    expect(pull).not.toHaveBeenCalled();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/Java — a technology this mentions/)).toBeTruthy();
  });
});
