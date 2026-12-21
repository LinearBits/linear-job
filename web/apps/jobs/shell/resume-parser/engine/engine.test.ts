import { describe, expect, it } from 'vitest';
import { normalizeDate } from './dates';
import { resumeEntities, scanEducationEntities } from './entities';
import { weightedRatio } from './fuzzy';
import { EmptyResumeError, PARSER_CATALOG, parseResume } from './index';
import { reflowLayout } from './layout';
import { extractPhone } from './phone';
import { sectionHeading } from './sections';
import { canonicalSkill, inferSkills } from './skills';

const SAMPLE_RESUME = `MAYA CHEN
Senior Product Engineer
Austin, TX · maya.chen@example.com · (512) 555-0148
https://linkedin.com/in/mayachen · https://mayachen.dev

SUMMARY
Product-minded engineer with 8 years of experience building accessible, data-intensive web applications. Led platform initiatives that improved release confidence and made complex workflows easier to understand.

SKILLS
TypeScript, React, Node.js, Go, PostgreSQL, GraphQL, AWS, Docker, Figma, Design Systems, Accessibility, Technical Leadership

EXPERIENCE
Senior Product Engineer | Northstar Labs | Austin, TX
March 2021 – Present
- Led a cross-functional team of 6 to rebuild the analytics workspace in React and TypeScript, cutting task completion time by 34%.
- Designed a typed component platform adopted by 5 product teams and reduced duplicated UI code by 41%.
- Introduced contract testing and deployment previews, improving successful weekly releases from 88% to 98%.

Software Engineer | Orbit Commerce | Remote
June 2017 – February 2021
- Built Node.js and PostgreSQL services processing 2.4M inventory updates per day.
- Partnered with design to ship an accessible merchant dashboard used by 12,000 businesses.
- Mentored 4 engineers and facilitated architecture reviews across the checkout group.

EDUCATION
University of Texas at Austin
B.S. in Computer Science, 2017

PROJECTS
OpenTelemetry Explorer | React, Go, ClickHouse
Interactive trace explorer for debugging distributed systems. https://github.com/mayachen/otel-explorer

CERTIFICATIONS
AWS Certified Solutions Architect – Associate

LANGUAGES
English (Native), Mandarin (Professional)`;

describe('in-browser resume engines', () => {
  it('offers three distinct models with the unified pipeline first', () => {
    expect(PARSER_CATALOG.map((parser) => parser.id)).toEqual([
      'unified-v1',
      'layout-v1',
      'rules-v1',
    ]);
    expect(PARSER_CATALOG.every((parser) => parser.capabilities.includes('runs-in-browser'))).toBe(
      true,
    );
  });

  it('structures the sample resume with the unified pipeline', () => {
    const result = parseResume(SAMPLE_RESUME, 'unified-v1');
    const { resume, diagnostics } = result;
    expect(result.parser.id).toBe('unified-v1');
    expect(resume.name).toBe('MAYA CHEN');
    expect(resume.headline).toBe('Senior Product Engineer');
    expect(resume.email).toBe('maya.chen@example.com');
    expect(resume.phone).toBe('+1 512-555-0148');
    expect(resume.location).toBe('Austin, TX');
    expect(resume.links).toEqual(['https://linkedin.com/in/mayachen', 'https://mayachen.dev']);
    expect(resume.summary).toMatch(/^Product-minded engineer/);
    expect(resume.skills.slice(0, 5)).toEqual([
      'TypeScript',
      'React',
      'Node.js',
      'Go',
      'PostgreSQL',
    ]);
    expect(resume.experience).toHaveLength(2);
    expect(resume.experience[0]).toMatchObject({
      role: 'Senior Product Engineer',
      company: 'Northstar Labs',
      location: 'Austin, TX',
      startDate: '2021-03',
      endDate: 'Present',
      current: true,
    });
    expect(resume.experience[0]?.highlights).toHaveLength(3);
    expect(resume.experience[1]).toMatchObject({
      role: 'Software Engineer',
      company: 'Orbit Commerce',
      location: 'Remote',
      startDate: '2017-06',
      endDate: '2021-02',
      current: false,
    });
    expect(resume.education[0]).toMatchObject({
      institution: 'University of Texas at Austin',
      degree: 'B.S.',
      field: 'Computer Science',
      endDate: '2017',
    });
    expect(resume.projects[0]?.link).toBe('https://github.com/mayachen/otel-explorer');
    expect(resume.certifications).toEqual(['AWS Certified Solutions Architect – Associate']);
    expect(resume.languages).toEqual(['English (Native)', 'Mandarin (Professional)']);
    expect(diagnostics.missingFields).toEqual([]);
    expect(diagnostics.recognizedSections).toEqual([
      'summary',
      'skills',
      'experience',
      'education',
      'projects',
      'certifications',
      'languages',
    ]);
    expect(diagnostics.confidence).toBe(0.99);
    expect(diagnostics.metrics['layoutReflowApplied']).toBe(1);
  });

  it('gives each model its own reading of the same text', () => {
    const rules = parseResume(SAMPLE_RESUME, 'rules-v1');
    expect(rules.resume.education[0]?.institution).toBe('University of Texas at Austin');
    expect(rules.diagnostics.metrics['entityCount']).toBe(0);
    expect(
      parseResume(SAMPLE_RESUME, 'unified-v1').diagnostics.metrics['entityCount'],
    ).toBeGreaterThan(0);
  });

  it('refuses empty text and unknown models', () => {
    expect(() => parseResume('   ', 'rules-v1')).toThrow(EmptyResumeError);
    expect(() => parseResume(SAMPLE_RESUME, 'spark-nlp-v1')).toThrow(/not available/);
  });

  it('reports missing details and unrecognised layout', () => {
    const { diagnostics } = parseResume(
      'Just a line of text about nothing in particular.',
      'rules-v1',
    );
    expect(diagnostics.missingFields).toEqual([
      'name',
      'email',
      'summary',
      'skills',
      'experience',
      'education',
    ]);
    expect(diagnostics.warnings).toContain('No recognized section headings were found.');
  });

  it('splits experience entries with "at" headers and inline dates', () => {
    const { resume } = parseResume(
      [
        'Jordan Lee',
        'jordan@example.com',
        '',
        'Work Experience',
        'Data Analyst at Acme Corp',
        'Jan 2019 - Dec 2020',
        '- Built dashboards in Tableau and SQL.',
        'Lead Engineer at Initech Inc',
        '05/2021 - now',
        '- Shipped Python services.',
      ].join('\n'),
      'unified-v1',
    );
    expect(
      resume.experience.map(({ role, company, startDate, endDate }) => [
        role,
        company,
        startDate,
        endDate,
      ]),
    ).toEqual([
      ['Data Analyst', 'Acme Corp', '2019-01', '2020-12'],
      ['Lead Engineer', 'Initech Inc', '2021-05', 'Present'],
    ]);
    expect(resume.skills).toEqual(expect.arrayContaining(['Tableau', 'SQL', 'Python']));
  });

  const experienceOf = (...body: string[]) =>
    parseResume(
      ['Jordan Lee', 'jordan@example.com', '', 'Work Experience', ...body].join('\n'),
      'unified-v1',
    ).resume.experience;

  it('reads round and symbol-font bullets as highlights', () => {
    const [entry] = experienceOf(
      'Data Analyst at Acme Corp',
      'Jan 2019 - Dec 2020',
      '● Built dashboards in Tableau.',
      '\uf0b7 Trained twelve analysts.',
    );
    expect(entry?.role).toBe('Data Analyst');
    expect(entry?.company).toBe('Acme Corp');
    expect(entry?.highlights).toEqual(['Built dashboards in Tableau.', 'Trained twelve analysts.']);
  });

  it('keeps a bullet that mentions a year range inside its entry', () => {
    const entries = experienceOf(
      'Data Analyst at Acme Corp',
      'Jan 2019 - Dec 2020',
      '- Grew revenue from 2019 - 2020 by 40%.',
      '- Built dashboards.',
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.highlights).toEqual([
      'Grew revenue from 2019 - 2020 by 40%.',
      'Built dashboards.',
    ]);
    expect([entries[0]?.startDate, entries[0]?.endDate]).toEqual(['2019-01', '2020-12']);
  });

  it('drops the brackets a date range leaves behind', () => {
    const [entry] = experienceOf('Data Analyst', 'Acme Corp (2019 - 2021)', '- Built dashboards.');
    expect(entry?.company).toBe('Acme Corp');
  });

  it('splits a degree from its field at "in" before "of"', () => {
    const { resume } = parseResume(
      [
        'Jordan Lee',
        'jordan@example.com',
        '',
        'Education',
        'Bachelor of Science in Computer Science',
        'State University',
        '2014 - 2018',
      ].join('\n'),
      'unified-v1',
    );
    expect(resume.education[0]?.degree).toBe('Bachelor of Science');
    expect(resume.education[0]?.field).toBe('Computer Science');
  });

  it('keeps a labelled bullet inside its section', () => {
    const { resume } = parseResume(
      [
        'Jordan Lee',
        'jordan@example.com',
        '',
        'Work Experience',
        'Data Analyst at Acme Corp',
        'Jan 2019 - Dec 2020',
        '- Tools: Tableau, Looker',
        '- Built dashboards.',
        '',
        'Skills: Go, Rust',
      ].join('\n'),
      'unified-v1',
    );
    expect(resume.experience).toHaveLength(1);
    expect(resume.experience[0]?.highlights).toEqual([
      'Tools: Tableau, Looker',
      'Built dashboards.',
    ]);
    expect(resume.skills.slice(0, 2)).toEqual(['Go', 'Rust']);
  });

  it('reads "role, company" as a role and a company, not a place', () => {
    const [entry] = experienceOf('Software Engineer, Google', '2019 - 2021', '- Built things.');
    expect(entry).toMatchObject({ role: 'Software Engineer', company: 'Google', location: '' });

    const [titled] = experienceOf('Director, Product Management', 'Initech', '2019 - 2021');
    expect(titled).toMatchObject({
      role: 'Director, Product Management',
      company: 'Initech',
      location: '',
    });

    const [placed] = experienceOf('Data Analyst, Acme Corp', 'Austin, TX', '2019 - 2021');
    expect(placed).toMatchObject({
      role: 'Data Analyst',
      company: 'Acme Corp',
      location: 'Austin, TX',
    });
  });

  it('lets a bulleted label open its section outside jobs and projects', () => {
    const { resume } = parseResume(
      [
        'Jordan Lee',
        'jordan@example.com',
        '',
        'Summary',
        'Seasoned engineer.',
        '• Skills: Python, Go, SQL',
        '• Languages: English, French',
      ].join('\n'),
      'unified-v1',
    );
    expect(resume.summary).toBe('Seasoned engineer.');
    expect(resume.skills).toEqual(expect.arrayContaining(['Python', 'Go', 'SQL']));
    expect(resume.languages).toEqual(['English', 'French']);
  });

  it('reads bulleted job lines as separate dated entries', () => {
    const entries = experienceOf(
      '• Software Engineer, Google, Jan 2019 - Dec 2021',
      '• Data Analyst, Acme, 2016 - 2018',
    );
    expect(entries.map(({ startDate, endDate }) => [startDate, endDate])).toEqual([
      ['2019-01', '2021-12'],
      ['2016', '2018'],
    ]);
  });

  it('prefers a company on its own line to the tail of "title, department"', () => {
    const [titled] = experienceOf('Director, Engineering', 'Globex', '2019 - 2021');
    expect(titled).toMatchObject({ role: 'Director, Engineering', company: 'Globex' });

    const [described] = experienceOf(
      'Software Engineer, Google',
      '2019 - 2021',
      'Built search tools for the ads team.',
    );
    expect(described).toMatchObject({ role: 'Software Engineer', company: 'Google' });
  });

  const educationOf = (...body: string[]) =>
    parseResume(
      ['Jordan Lee', 'jordan@example.com', '', 'Education', ...body].join('\n'),
      'unified-v1',
    ).resume.education;

  it('reads the state codes MA and MS as places, not degrees', () => {
    const boston = educationOf(
      'Massachusetts Institute of Technology',
      'Cambridge, MA',
      'B.S. in Computer Science, 2017',
    );
    expect(boston).toHaveLength(1);
    expect(boston[0]).toMatchObject({
      institution: 'Massachusetts Institute of Technology',
      degree: 'B.S.',
      field: 'Computer Science',
      location: 'Cambridge, MA',
    });

    const oxford = educationOf('University of Mississippi, Oxford, MS 38677', '2010 - 2014');
    expect(oxford).toHaveLength(1);
    expect(oxford[0]).toMatchObject({ institution: 'University of Mississippi', degree: '' });

    const masters = educationOf('MS in Data Science', 'Boston University, Boston, MA', '2019');
    expect(masters).toHaveLength(1);
    expect(masters[0]).toMatchObject({ degree: 'MS', field: 'Data Science' });
  });
});

describe('engine helpers', () => {
  it('recognises fuzzy and remainder headings but not short tokens', () => {
    expect(sectionHeading('WORK EXPERIENCE')).toEqual({ section: 'experience', remainder: '' });
    expect(sectionHeading('Skills: Go, Rust')).toEqual({
      section: 'skills',
      remainder: 'Go, Rust',
    });
    expect(sectionHeading('Experiences')?.section).toBe('experience');
    expect(sectionHeading('ED')).toBeNull();
    expect(sectionHeading('Senior Product Engineer')).toBeNull();
  });

  it('normalizes skills through aliases and close spellings', () => {
    expect(canonicalSkill('golang')).toBe('Go');
    expect(canonicalSkill('Kubernetess')).toBe('Kubernetes');
    expect(canonicalSkill('Design Systems')).toBe('Design Systems');
    expect(inferSkills('Built C++ and C# tools on node.js')).toEqual(
      expect.arrayContaining(['C++', 'C#', 'Node.js']),
    );
  });

  it('normalizes dates and phone numbers', () => {
    expect(normalizeDate('Sept. 2020')).toBe('2020-09');
    expect(normalizeDate('3/2018')).toBe('2018-03');
    expect(normalizeDate('2018-11')).toBe('2018-11');
    expect(normalizeDate('Ongoing')).toBe('Present');
    expect(extractPhone('Call (512) 555-0148')).toBe('+1 512-555-0148');
    expect(extractPhone('+20 100 123 4567')).toBe('+20 100 123 4567');
    expect(extractPhone('2017 - 2021')).toBe('');
    expect(extractPhone('Austin, TX 78701\n512-555-0148')).toBe('+1 512-555-0148');
  });

  it('repairs hyphenated and soft-wrapped lines', () => {
    expect(reflowLayout('Built a comp-\nuter vision\nplatform for\n- Bullet')).toBe(
      'Built a computer vision platform for\n- Bullet',
    );
  });

  it('finds education and organisation entities', () => {
    expect(scanEducationEntities('M.Sc. in Data Science, Cairo University')).toEqual([
      { text: 'M.Sc.', label: 'DEGREE' },
      { text: 'Data Science', label: 'FIELD' },
      { text: 'Cairo University', label: 'INSTITUTION' },
    ]);
    expect(resumeEntities('Engineer at Northstar Labs in Chicago')).toEqual([
      { text: 'Northstar Labs', label: 'ORG' },
      { text: 'Chicago', label: 'GPE' },
    ]);
  });

  it('scores near-identical headings above the cutoff', () => {
    expect(weightedRatio('experiences', 'experience')).toBeGreaterThanOrEqual(92);
    expect(weightedRatio('skills', 'technical skills')).toBeLessThan(92);
  });
});
