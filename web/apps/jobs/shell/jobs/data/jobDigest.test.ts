import { describe, expect, it } from 'vitest';
import { buildJobDigest, extractHighlights, extractSkills, htmlToPlainText } from './jobDigest';

const FULL_DESCRIPTION = `We're building the payments infrastructure for the internet. As a Senior Backend Engineer on the Payments team, you'll design and scale the services that move billions of dollars.

What you'll do:
- Design and build resilient backend services in Go and TypeScript
- Own critical payment APIs end to end, from schema to rollout
- Partner with product and design to ship customer-facing features

What we're looking for:
- 5+ years of experience building distributed systems
- Strong background in PostgreSQL and event-driven architectures with Kafka
- Experience operating services on AWS and Kubernetes

Nice to have:
- Familiarity with Rust
- Prior fintech experience

Benefits:
- Unlimited PTO
- Top-tier health insurance`;

describe('buildJobDigest', () => {
  const digest = buildJobDigest(FULL_DESCRIPTION, 'Senior Backend Engineer');

  it('extracts an opening summary sentence', () => {
    expect(digest.summary).toContain('payments infrastructure');
    expect(digest.summary).not.toContain('What you');
  });

  it('splits responsibilities from requirements', () => {
    expect(digest.responsibilities).toHaveLength(3);
    expect(digest.responsibilities[0]).toMatch(/resilient backend services/i);
    expect(digest.requirements.some((r) => /5\+ years/i.test(r))).toBe(true);
  });

  it('captures nice-to-have separately', () => {
    expect(digest.niceToHave).toHaveLength(2);
    expect(digest.niceToHave[0]).toMatch(/rust/i);
  });

  it('does not leak benefits bullets into any section', () => {
    const all = [...digest.responsibilities, ...digest.requirements, ...digest.niceToHave];
    expect(all.some((b) => /PTO|health insurance/i.test(b))).toBe(false);
  });

  it('detects the tech stack as skills', () => {
    expect(digest.skills).toEqual(
      expect.arrayContaining(['TypeScript', 'Go', 'PostgreSQL', 'Kafka', 'AWS', 'Kubernetes']),
    );
  });

  it('is not marked sparse', () => {
    expect(digest.sparse).toBe(false);
  });
});

describe('htmlToPlainText', () => {
  it('leaves plain text and generics alone', () => {
    expect(htmlToPlainText('Experience with Vec<T> generics')).toBe(
      'Experience with Vec<T> generics',
    );
  });

  it('flattens word-style HTML into readable text', () => {
    const plain = htmlToPlainText(
      '<p><span style="font-size: 12pt;"><strong>About the role:</strong></span></p>' +
        '<p><span style="font-size: 12pt;"><em>Senior Software Engineer</em></span></p>' +
        '<ul><li>Build agents</li><li>Own MCP</li></ul>',
    );
    expect(plain).toContain('About the role:');
    expect(plain).toContain('Senior Software Engineer');
    expect(plain).toContain('- Build agents');
    expect(plain).toContain('- Own MCP');
    expect(plain).not.toMatch(/<[^>]+>/);
  });

  it('handles entity-escaped Greenhouse HTML', () => {
    expect(htmlToPlainText('&lt;p&gt;We ship &amp;amp; iterate&lt;/p&gt;')).toBe(
      'We ship & iterate',
    );
  });
});

describe('buildJobDigest — HTML descriptions', () => {
  it('structures HTML postings instead of treating markup as prose', () => {
    const digest = buildJobDigest(
      '<p><strong>About the role:</strong></p>' +
        '<p>Join our AI Engineering team building agent infrastructure.</p>' +
        '<p><strong>What you will be doing:</strong></p>' +
        '<ul><li>Design reusable AI capabilities</li><li>Develop and maintain our internal MCP server</li></ul>' +
        '<p><strong>Requirements:</strong></p>' +
        '<ul><li>5+ years of experience with Python</li><li>Strong background in distributed systems</li></ul>',
      'Senior Software Engineer',
    );
    expect(digest.sparse).toBe(false);
    expect(digest.responsibilities.some((r) => /MCP server/i.test(r))).toBe(true);
    expect(digest.requirements.some((r) => /5\+ years/i.test(r))).toBe(true);
    expect(digest.summary).not.toMatch(/<[^>]+>/);
  });
});

describe('buildJobDigest — thin / unstructured text', () => {
  it('still produces a summary from a heading-less blurb', () => {
    const digest = buildJobDigest(
      'Product Engineer on the Growth team at Linear. You will build delightful product experiences with React and TypeScript.',
      'Product Engineer',
    );
    expect(digest.summary).toMatch(/Product Engineer/i);
    expect(digest.skills).toEqual(expect.arrayContaining(['React', 'TypeScript']));
  });

  it('classifies loose bullets without headings heuristically', () => {
    const digest = buildJobDigest(
      'Join us.\n- Build features across the stack\n- 5+ years of experience with Python required',
    );
    expect(digest.responsibilities.some((r) => /Build features/i.test(r))).toBe(true);
    expect(digest.requirements.some((r) => /5\+ years/i.test(r))).toBe(true);
  });

  it('skips a bare "📋 Description" heading instead of making it the summary', () => {
    const digest = buildJobDigest(
      '📋 Description\n\n- Own the Go clients and their ecosystem\n- Speak at meetups\n🎯 Requirements\n\n- 5+ years in software',
    );
    expect(digest.summary).toBe('');
    expect(digest.responsibilities).toEqual([
      'Own the Go clients and their ecosystem',
      'Speak at meetups',
    ]);
    expect(digest.requirements).toEqual(['5+ years in software']);
  });

  it('keeps "About the role" as the responsibilities heading', () => {
    const digest = buildJobDigest('About the role\n- Ship the billing service');
    expect(digest.responsibilities).toEqual(['Ship the billing service']);
  });

  it('flags an empty description as sparse', () => {
    const digest = buildJobDigest('');
    expect(digest.sparse).toBe(true);
    expect(digest.summary).toBe('');
  });

  it('pulls skills from the title even with no body', () => {
    const digest = buildJobDigest('', 'Senior iOS Engineer (Swift)');
    expect(digest.skills).toContain('Swift');
  });
});

describe('extractSkills', () => {
  it('is case-insensitive and de-duplicated', () => {
    expect(extractSkills('We love PYTHON and python and TypeScript')).toEqual([
      'TypeScript',
      'Python',
    ]);
  });

  it('returns an empty array for skill-free text', () => {
    expect(extractSkills('We value curiosity and teamwork')).toEqual([]);
  });

  it('detects symbol-heavy stacks (C++, C#, .NET) in normal prose', () => {
    expect(extractSkills('Strong C++ skills required')).toContain('C++');
    expect(extractSkills('Experience with C# and the .NET ecosystem')).toContain('C#');
    expect(extractSkills('We build on ASP.NET Core')).toContain('C#');
  });

  it('does not treat "internet" as a .NET match', () => {
    expect(extractSkills('Passion for the internet')).not.toContain('C#');
  });

  const commonEnglish: [string, string][] = [
    ['We go above and beyond for our customers', 'Go'],
    ['Go above and beyond expectations', 'Go'],
    ['You will own our go-to-market motion', 'Go'],
    ['Drive the Go-To-Market strategy', 'Go'],
    ['You react quickly to customer feedback', 'React'],
    ['React quickly to shifting priorities', 'React'],
    ['Go from idea to launch in weeks', 'Go'],
    ['Go all-in on quality', 'Go'],
    ['React with empathy when users struggle', 'React'],
    ['Spring 2026 internship program', 'Spring'],
    ['We make swift, data-driven decisions', 'Swift'],
    ['Swift decisions are valued here', 'Swift'],
  ];

  it.each(commonEnglish)('does not tag common English "%s" as %s', (text, skill) => {
    expect(extractSkills(text)).not.toContain(skill);
  });

  const realTech: [string, string][] = [
    ['3+ years of experience with Go', 'Go'],
    ['Proficiency in Go/Java services', 'Go'],
    ['We write microservices in Golang', 'Go'],
    ['Deep experience with React and TypeScript', 'React'],
    ['You know reactjs inside out', 'React'],
    ['Build mobile apps with React Native', 'React'],
    ['Production experience with Spring Boot', 'Spring'],
    ['Deep knowledge of the Spring Framework', 'Spring'],
    ['Fluent in Swift and SwiftUI', 'Swift'],
    ['Senior iOS Engineer (Swift)', 'Swift'],
    ['Go, Rust, and Python in production', 'Go'],
    ['Strong React skills required', 'React'],
    ['Go engineers welcome', 'Go'],
  ];

  it.each(realTech)('still tags "%s" as %s', (text, skill) => {
    expect(extractSkills(text)).toContain(skill);
  });

  it('covers common ingest lexicon tokens missing from the original 49', () => {
    const text =
      'Salesforce SFDC HTML CSS REST FastAPI NestJS DynamoDB Jenkins Playwright OAuth DevOps';
    const found = extractSkills(text);
    expect(found).toEqual(
      expect.arrayContaining([
        'Salesforce',
        'HTML',
        'CSS',
        'REST',
        'FastAPI',
        'NestJS',
        'DynamoDB',
        'Jenkins',
        'Playwright',
        'OAuth',
        'DevOps',
      ]),
    );
  });
});

describe('buildJobDigest — heading heuristics', () => {
  it('does not treat an "As a …" intro sentence as a section heading', () => {
    const digest = buildJobDigest(
      'As a startup, we move fast and value ownership across the whole team.\n- Ship features weekly',
      'Software Engineer',
    );
    expect(digest.summary).toMatch(/As a startup/i);
    expect(digest.sparse).toBe(false);
  });
});

describe('extractHighlights', () => {
  it('surfaces seniority, years, comp and equity', () => {
    const h = extractHighlights('Senior role. 5+ years required. $150,000-$190,000 plus equity.');
    expect(h).toEqual(expect.arrayContaining(['Senior level', '5+ yrs experience', 'Equity']));
    expect(h.some((x) => /\$150,000-\$190,000/.test(x))).toBe(true);
  });

  it('returns nothing for a plain blurb', () => {
    expect(extractHighlights('A great place to work.')).toEqual([]);
  });

  it('takes seniority from the title, not a body mention', () => {
    const h = extractHighlights(
      'Join our team. You will report to the Director of Engineering.',
      'Junior Software Engineer',
    );
    expect(h).toContain('Junior level');
    expect(h).not.toContain('Director level');
  });

  it('falls back to only the first body sentence when there is no title', () => {
    const h = extractHighlights('Join our team. You will report to the Director of Engineering.');
    expect(h.some((x) => /level$/.test(x))).toBe(false);
    expect(extractHighlights('Senior role with impact. Reports to the VP.')).toContain(
      'Senior level',
    );
  });
});

describe('buildJobDigest — seniority chip', () => {
  it('derives the chip from the title, not a reporting line in the body', () => {
    const digest = buildJobDigest(
      'Great team and mission. You will report to the Director of Engineering.',
      'Junior Backend Engineer',
    );
    expect(digest.highlights).toContain('Junior level');
    expect(digest.highlights).not.toContain('Director level');
  });
});
