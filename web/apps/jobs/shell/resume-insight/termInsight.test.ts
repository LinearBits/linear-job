import { afterEach, describe, expect, it } from 'vitest';
import { setLiveTechSkills } from '@/content/techSkillsLive';
import type { TechSkillDef } from '@/content/techSkills.data';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import type { ResumeMapping } from '@/platform/api/resumesApi';
import { createTermFinder } from './terms';
import { termInsight, usageLine } from './termInsight';

const runtime = createTestRuntime();

const REACT: TechSkillDef = {
  id: 'react',
  name: 'React',
  kind: 'framework',
  categoryIds: [],
  summary: 'A library for building interfaces from components.',
  interviewQuestions: [
    {
      id: 'q1',
      kind: 'concept',
      difficulty: 'production',
      question: 'When does a component re-render?',
      whyAsked: 'It separates users from people who can debug it.',
      keyPoints: ['State change', 'Parent render'],
      conciseAnswer: 'When its state, context or parent changes.',
      deepAnswer: '',
      redFlags: ['Only mentions props'],
      followUps: ['How would you stop one?'],
      source: 'curated',
    },
  ],
};

const RESUME: Partial<ResumeMapping> = {
  skills: [
    { name: 'React', category: 'Frontend', tags: [], weight: 1 },
    { name: 'Redis', category: 'Data', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'Acme',
      role: 'Senior Engineer',
      start: '2022',
      end: 'Present',
      bullets: [
        { text: 'Rebuilt checkout in React and TypeScript.', tags: [] },
        { text: 'Ran triage for the ICU telemetry feed.', tags: [] },
      ],
    },
    {
      company: 'Beta',
      role: 'Engineer',
      start: '2019',
      end: '2022',
      bullets: [{ text: 'Shipped a React Native app.', tags: [] }],
    },
  ],
  projects: [{ name: 'Notes', tags: ['React'], bullets: [] }],
  glossary: [
    { term: 'ICU telemetry', what: 'Live heart monitoring.', ask: ['What did you alarm on?'] },
    { term: 'ICU', what: 'Intensive care unit.', ask: [] },
    { term: 'React', what: 'A UI library.', ask: ['Which React version did you move to?'] },
  ],
};
const finder = createTermFinder(RESUME, { runtime });
const marks = (text: string, find = finder.find) =>
  find(text).map((span) => [span.key, text.slice(span.start, span.end)]);

afterEach(() => setLiveTechSkills(null, runtime));

describe('createTermFinder', () => {
  it('finds the résumé’s own terms beside known skills, longest first', () => {
    expect(marks('Ran triage for the ICU telemetry feed in Python')).toEqual([
      ['ICU telemetry', 'ICU telemetry'],
      ['Python', 'Python'],
    ]);
  });

  it('keeps the case of short names and whole words only', () => {
    expect(marks('The icu was full')).toEqual([]);
    expect(marks('ICUs and SICU')).toEqual([]);
  });

  it('leaves everyday words to the vocabulary’s own guard', () => {
    const { find } = createTermFinder({
      glossary: [{ term: 'Go', what: 'A language.', ask: [] }],
    });
    expect(marks('Go above and beyond', find)).toEqual([]);
    expect(marks('Services in Go', find)).toEqual([['Go', 'Go']]);
  });

  it('takes a skill the résumé names at its word, wherever it is written as a name', () => {
    const text = 'Wrote the React console that support uses';
    expect(marks(text, createTermFinder({}).find)).toEqual([]);
    expect(marks(text)).toEqual([['React', 'React']]);
    expect(marks('React to incidents calmly')).toEqual([]);
  });

  it('marks job titles only when asked, and never a skill inside one', () => {
    const text = 'Worked as a Machine Learning Engineer';
    expect(marks(text)).toEqual([]);
    expect(marks(text, createTermFinder({}, { titles: true }).find)).toEqual([
      ['Machine Learning Engineer', 'Machine Learning Engineer'],
    ]);
  });
});

describe('termInsight', () => {
  it('explains a skill from the encyclopedia and shows where the résumé uses it', () => {
    setLiveTechSkills({ skills: [REACT], categories: [] }, runtime);
    const insight = termInsight('React', RESUME, finder, runtime);
    expect(insight.about).toBe(REACT.summary);
    expect(insight.kind).toBe('Frontend');
    expect(usageLine(insight)).toBe(
      'Used in 2 roles and 1 project, most recently Senior Engineer · Acme (2022 – Present)',
    );
    expect(insight.questions.map((q) => [q.personal, q.question])).toEqual([
      [
        true,
        '“Rebuilt checkout in React and TypeScript”: what was your part in this, and what would you do differently now?',
      ],
      [true, 'Which React version did you move to?'],
      [false, 'When does a component re-render?'],
    ]);
  });

  it('falls back to the note its upload left when the encyclopedia is off', () => {
    const insight = termInsight('ICU telemetry', RESUME, finder);
    expect(insight.about).toBe('Live heart monitoring.');
    expect(insight.encyclopediaId).toBeNull();
    expect(insight.mentions).toHaveLength(1);
  });

  it('says so when a listed skill has no work behind it', () => {
    const insight = termInsight('Redis', RESUME, finder);
    expect(usageLine(insight)).toBe('Listed as a skill. No role or project describes using it.');
    expect(insight.questions[0]?.question).toBe(
      'You list Redis. Where did you last use it, and what for?',
    );
  });

  it('cuts a long bullet at a word', () => {
    const text = `Used Kafka ${'to move events '.repeat(20)}`;
    const insight = termInsight(
      'Kafka',
      {
        experience: [
          { company: 'A', role: 'B', start: '', end: '', bullets: [{ text, tags: [] }] },
        ],
      },
      createTermFinder({}),
    );
    expect(insight.questions[0]?.question).toMatch(/^“Used Kafka .{80,150}(?:to|move|events)…”/);
  });

  it('names the skill group only when it says something', () => {
    const grouped = (category: string) => {
      const resume = { ...RESUME, skills: [{ name: 'Redis', category, tags: [], weight: 1 }] };
      return termInsight('Redis', resume, createTermFinder({})).kind;
    };
    expect(grouped('Data')).toBe('Data');
    expect(grouped('General')).toBe('');
  });
});
