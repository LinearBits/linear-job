import { describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import {
  dateReport,
  dateStyleOf,
  findDuplicateBullets,
  groupSkills,
  normalizeDates,
  pastTense,
  repeatedWords,
  resumeStats,
  setBulletText,
  tighterPresentation,
  weakOpenings,
} from './resumeFixers';

function mapping(over: Partial<ResumeMapping> = {}): ResumeMapping {
  return {
    contact: { name: 'Ada', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
    ...over,
  };
}

const role = (start: string, end: string, bullets: string[] = []) => ({
  company: 'Acme',
  role: 'Engineer',
  start,
  end,
  bullets: bullets.map((text) => ({ text, tags: [] })),
});

describe('dates', () => {
  it('reads each written style', () => {
    expect(dateStyleOf('Mar 2021')).toBe('MMM YYYY');
    expect(dateStyleOf('March 2021')).toBe('MMMM YYYY');
    expect(dateStyleOf('03/2021')).toBe('MM/YYYY');
    expect(dateStyleOf('2021-03')).toBe('MM/YYYY');
    expect(dateStyleOf('2021')).toBe('YYYY');
    expect(dateStyleOf('Present')).toBeNull();
    expect(dateStyleOf('')).toBeNull();
  });

  it('flags mixed month styles and unifies them without inventing months', () => {
    const m = mapping({
      experience: [
        role('Mar 2021', 'Present'),
        role('2019-01', 'February 2021'),
        role('2015', '2018'),
      ],
    });
    const report = dateReport(m);
    expect(report.mixed).toBe(true);

    const { mapping: next, changed } = normalizeDates(m, 'MMM YYYY');
    expect(changed).toBe(2);
    expect(next.experience.map((r) => [r.start, r.end])).toEqual([
      ['Mar 2021', 'Present'],
      ['Jan 2019', 'Feb 2021'],
      ['2015', '2018'],
    ]);
    expect(dateReport(next).mixed).toBe(false);
  });

  it('reads "May" as either month style', () => {
    const m = mapping({
      experience: [role('June 2020', 'May 2022'), role('May 2018', 'March 2020')],
    });
    const report = dateReport(m);
    expect(report.mixed).toBe(false);
    expect(report.dominant).toBe('MMMM YYYY');
    expect(report.total).toBe(4);
  });

  it('flags "May" next to numeric dates, which it can never match', () => {
    const m = mapping({ experience: [role('May 2019', 'Present'), role('01/2017', '04/2019')] });
    const report = dateReport(m);
    expect(report.mixed).toBe(true);
    expect(report.dominant).toBe('MM/YYYY');
  });

  it('returns the same mapping when nothing changes', () => {
    const m = mapping({ experience: [role('Mar 2021', 'Present')] });
    expect(normalizeDates(m, 'MMM YYYY').mapping).toBe(m);
  });
});

describe('groupSkills', () => {
  it('sorts flat skills into groups and keeps existing categories', () => {
    const m = mapping({
      skills: [
        { name: 'Terraform', category: '', tags: [], weight: 1 },
        { name: 'TypeScript', category: '', tags: [], weight: 1 },
        { name: 'PostgreSQL', category: '', tags: [], weight: 1 },
        { name: 'React', category: '', tags: [], weight: 1 },
        { name: 'Figma', category: 'Design', tags: [], weight: 1 },
      ],
    });
    const { mapping: next, grouped } = groupSkills(m);
    expect(grouped).toBe(4);
    expect(next.skills.map((s) => [s.name, s.category])).toEqual([
      ['TypeScript', 'Languages'],
      ['React', 'Frameworks'],
      ['Terraform', 'Cloud & DevOps'],
      ['PostgreSQL', 'Databases'],
      ['Figma', 'Design'],
    ]);
    expect(next.presentation?.skillLayout).toBe('grouped');
  });
});

describe('findDuplicateBullets', () => {
  it('pairs near-identical bullets across roles', () => {
    const m = mapping({
      experience: [
        role('2020', '2022', [
          'Built a Kafka pipeline that processed 2M events per day for billing',
        ]),
        role('2018', '2020', [
          'Built Kafka pipeline processing 2M events per day for the billing team',
          'Mentored three interns',
        ]),
      ],
    });
    const pairs = findDuplicateBullets(m);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.a.path).toBe('experience.0.bullets.0.text');
    expect(pairs[0]!.b.path).toBe('experience.1.bullets.0.text');
  });
});

describe('weak openings', () => {
  it('rewrites only the opening phrase', () => {
    const m = mapping({
      experience: [
        role('2020', '2022', [
          'Responsible for the payments API',
          'Helped build the release pipeline',
          'Shipped search to 3M users',
        ]),
      ],
    });
    const upgrades = weakOpenings(m);
    expect(upgrades.map((u) => u.after)).toEqual([
      'Owned the payments API',
      'Built the release pipeline',
    ]);
    const next = setBulletText(m, upgrades[1]!.path, upgrades[1]!.after);
    expect(next.experience[0]!.bullets[1]!.text).toBe('Built the release pipeline');
    expect(next.experience[0]!.bullets[0]!.text).toBe('Responsible for the payments API');
  });

  it('turns a gerund after a weak opener into the past tense and skips what it cannot read', () => {
    const m = mapping({
      experience: [
        role('2020', '2022', [
          'Responsible for building the payments API',
          'Responsible for everything on call',
          'Worked on improving checkout latency',
          'Worked on the billing service',
          'Helped the team migrate to Kafka',
          'Helped customers reduce churn',
          'Helped with onboarding new hires',
          'Assisted in designing the schema',
          'Helped to ship the mobile app',
        ]),
      ],
    });
    expect(weakOpenings(m).map((u) => u.after)).toEqual([
      'Built the payments API',
      'Improved checkout latency',
      'Contributed to the billing service',
      'Onboarded new hires',
      'Shipped the mobile app',
    ]);
  });

  it('turns every joined verb, and leaves a bullet it cannot finish', () => {
    const m = mapping({
      experience: [
        role('2020', '2022', [
          'Responsible for building and maintaining the CI pipeline',
          'Helped design and build the payments API',
          'Responsible for debugging production incidents',
          'Responsible for designing, testing, and deploying services',
          'Helped design and roll out the new pricing',
          'Worked with React, Redux and TypeScript to ship the dashboard',
          'Worked with the data science team on forecasting',
        ]),
      ],
    });
    expect(weakOpenings(m).map((u) => u.after)).toEqual([
      'Built and maintained the CI pipeline',
      'Designed and built the payments API',
      'Debugged production incidents',
      'Designed, tested, and deployed services',
      'Partnered with the data science team on forecasting',
    ]);
  });

  it('conjugates base verbs', () => {
    expect(pastTense('build')).toBe('built');
    expect(pastTense('improve')).toBe('improved');
    expect(pastTense('ship')).toBe('shipped');
    expect(pastTense('deploy')).toBe('deployed');
    expect(pastTense('apply')).toBe('applied');
    expect(pastTense('debug')).toBe('debugged');
  });
});

describe('tighterPresentation', () => {
  it('tightens spacing, then line height, then margins, then type, then stops', () => {
    let p = tighterPresentation({ sectionSpacing: 'airy' });
    const steps = [];
    while (p) {
      steps.push(p);
      p = tighterPresentation(p);
    }
    expect(steps[0]).toMatchObject({ sectionSpacing: 'standard' });
    expect(steps.at(-1)).toMatchObject({
      sectionSpacing: 'tight',
      lineHeight: 'compact',
      pageMargin: 'narrow',
      fontScale: 0.88,
    });
  });
});

describe('resumeStats', () => {
  it('counts words, bullets and read time', () => {
    const m = mapping({ experience: [role('2020', '2022', ['One two', 'Three'])] });
    const stats = resumeStats('one two three four five', m);
    expect(stats.words).toBe(5);
    expect(stats.bullets).toBe(2);
    expect(stats.readSeconds).toBeGreaterThan(0);
  });
});

describe('repeatedWords', () => {
  it('finds words used three or more times, most-used first, skipping skills and glue', () => {
    const m = mapping({
      summary: 'Developed reliable services with Kafka.',
      skills: [{ name: 'Kafka', category: '', tags: [], weight: 1 }],
      experience: [
        role('2020', '2022', [
          'Developed the billing service with Kafka.',
          'Developed reliable alerting with Kafka.',
          'Developed the onboarding flow.',
          'Improved reliable deploys with Kafka.',
        ]),
      ],
    });
    expect(repeatedWords(m)).toEqual([
      { word: 'developed', count: 4 },
      { word: 'reliable', count: 3 },
    ]);
  });

  it('returns nothing for varied writing', () => {
    expect(repeatedWords(mapping({ summary: 'Built, shipped and scaled things.' }))).toEqual([]);
  });
});
