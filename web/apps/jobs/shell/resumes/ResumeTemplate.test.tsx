/** @vitest-environment happy-dom */
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RESUME_TEMPLATES, ResumeTemplate, availableResumeTemplates } from './ResumeTemplate';
import type { ResumeTemplateEditor } from './customize/editorModel';
import type { ResumeMapping } from './data/resumesApi';

function mapping(): ResumeMapping {
  return {
    contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: '', location: '', links: [] },
    summary: 'Engineer shipping React frontends.',
    skills: [{ name: 'React', category: 'Frontend', tags: ['frontend'], weight: 3 }],
    experience: [
      {
        company: 'Acme',
        role: 'Senior Backend Engineer',
        start: '2020',
        end: '',
        bullets: [{ text: 'Built Go services on Kubernetes', tags: ['backend'] }],
      },
    ],
    projects: [],
    education: [],
    certifications: [],
  };
}

describe('ResumeTemplate', () => {
  it('names the candidate in an h2, leaving the page its one h1', () => {
    const { container } = render(<ResumeTemplate mapping={mapping()} />);
    expect(container.querySelector('h1')).toBeNull();
    expect(container.querySelector('h2.resume-template__name')?.textContent).toBe('Ada Lovelace');
  });

  it('renders zero entity spans by default (PDF export regression guard)', () => {
    const { container } = render(<ResumeTemplate mapping={mapping()} />);
    expect(container.querySelectorAll('[data-entity]')).toHaveLength(0);
    expect(container.querySelector('.resume-template--interactive')).toBeNull();
    expect(container.querySelector('.resume-entity')).toBeNull();
  });

  it('renders parser-provided locations, current state, and project links', () => {
    const m = mapping();
    m.experience[0] = {
      ...m.experience[0]!,
      location: 'Chicago, IL',
      current: false,
    };
    m.projects = [
      {
        name: 'Compiler Lab',
        link: 'https://example.com/compiler',
        tags: [],
        bullets: [],
      },
    ];
    m.education = [
      {
        school: 'University of London',
        degree: 'BSc Mathematics',
        location: 'London, UK',
        start: '2016',
        end: '2020',
        details: '',
      },
    ];

    const { container } = render(<ResumeTemplate mapping={m} />);
    expect(container.textContent).toContain('Acme · Chicago, IL');
    expect(container.textContent).not.toContain('2020 – Present');
    expect(container.textContent).toContain('https://example.com/compiler');
    expect(container.textContent).toContain('London, UK');
  });

  it('never prints empty brackets or separators for missing fields', () => {
    const m = mapping();
    m.contact = {
      name: 'Jordan Rivera',
      email: 'jordan@example.com',
      phone: ' ',
      location: '',
      links: ['', 'github.com/jrivera'],
    };
    m.skills = [
      { name: 'Go', category: '  ', tags: [], weight: 1 },
      { name: ' ', category: 'Orphan', tags: [], weight: 1 },
    ];
    m.experience = [
      {
        company: 'Northwind Payments ()',
        role: 'Senior Software Engineer',
        start: '2021',
        end: 'Present',
        bullets: [
          { text: 'Shipped the ledger.', tags: [] },
          { text: '  ', tags: [] },
        ],
      },
    ];
    m.education = [
      {
        school: 'University of Texas at Austin',
        degree: '',
        start: '',
        end: '',
        details: '',
      },
    ];
    m.certifications = [{ name: '' }, { name: 'CKA', issuer: '', date: '' }];
    m.languages = ['', 'Spanish'];
    m.awards = [' '];

    const { container } = render(<ResumeTemplate mapping={m} />);
    const text = container.textContent ?? '';

    expect(text).toContain('Northwind Payments');
    expect(text).not.toContain('()');
    expect(text).not.toContain('( )');
    expect(text).not.toMatch(/—\s*University/);
    expect(text).toContain('University of Texas at Austin');
    // One contact line, links included, with no separator left dangling.
    expect(container.querySelector('.resume-template__contact')!.textContent).toBe(
      'jordan@example.com · github.com/jrivera',
    );
    expect(container.querySelector('.resume-template__skills')!.textContent).toBe('Go');
    const section = (title: string) =>
      Array.from(container.querySelectorAll('.resume-template__section')).find(
        (candidate) => candidate.querySelector('h2')?.textContent === title,
      )!;
    expect(section('Experience').querySelectorAll('li')).toHaveLength(1);
    expect(section('Certifications').textContent).toBe('CertificationsCKA');
    expect(section('Education').querySelector('.resume-template__dates')).toBeNull();
    const headings = Array.from(container.querySelectorAll('.resume-template__section h2')).map(
      (heading) => heading.textContent,
    );
    expect(headings).not.toContain('Awards');
    expect(text).toContain('Spanish');
    expect(text).not.toContain(' · Spanish');
  });

  it('decorates skills, roles, and bullet mentions when interactive', () => {
    const { container } = render(<ResumeTemplate mapping={mapping()} interactive />);
    expect(container.querySelector('.resume-template--interactive')).not.toBeNull();

    const skillKeys = Array.from(container.querySelectorAll('[data-entity="skill"]')).map(
      (el) => (el as HTMLElement).dataset.entityKey,
    );
    // Skills section entry + summary mention + bullet mentions.
    expect(skillKeys).toContain('React');
    expect(skillKeys).toContain('Go');
    expect(skillKeys).toContain('Kubernetes');

    const titles = Array.from(container.querySelectorAll('[data-entity="title"]')).map(
      (el) => (el as HTMLElement).dataset.entityKey,
    );
    expect(titles).toEqual(['Senior Backend Engineer']);

    const span = container.querySelector('[data-entity="skill"]') as HTMLElement;
    expect(span.getAttribute('role')).toBe('button');
    expect(span.getAttribute('aria-haspopup')).toBe('dialog');
    expect(span.tabIndex).toBe(0);
  });

  it('clusters adjacent comma/space-separated skills into one group', () => {
    const m = mapping();
    m.experience[0]!.bullets = [{ text: 'Stack: Go, Python and Redis daily', tags: [] }];
    const { container } = render(<ResumeTemplate mapping={m} interactive />);
    const group = container.querySelector('.resume-entity-group');
    expect(group).not.toBeNull();
    expect(group!.querySelectorAll('[data-entity="skill"]')).toHaveLength(3);
  });

  it('detects job titles inside free text', () => {
    const m = mapping();
    m.summary = 'Senior Backend Engineer focused on Go.';
    const { container } = render(<ResumeTemplate mapping={m} interactive />);
    const titles = Array.from(container.querySelectorAll('[data-entity="title"]')).map(
      (el) => (el as HTMLElement).dataset.entityKey,
    );
    expect(titles).toContain('Senior Backend Engineer');
  });

  it('decorates each skill inside a multi-skill skills-section entry', () => {
    const m = mapping();
    m.skills = [{ name: 'React, Node.js', category: 'Web', tags: [], weight: 1 }];
    const { container } = render(<ResumeTemplate mapping={m} interactive />);
    const keys = Array.from(
      container.querySelectorAll('.resume-template__skills [data-entity="skill"]'),
    ).map((el) => (el as HTMLElement).dataset.entityKey);
    expect(keys).toEqual(['React', 'Node.js']);
  });

  it('keeps the focus highlight working alongside interactivity', () => {
    const { container } = render(
      <ResumeTemplate mapping={mapping()} interactive focus="backend" />,
    );
    expect(container.querySelector('.resume-template__highlight')).not.toBeNull();
  });

  it('hides parser-internal skill categories in the preview', () => {
    const m = mapping();
    m.skills = [
      { name: 'Go', category: 'parsed', tags: [], weight: 1 },
      { name: 'Java', category: 'general', tags: [], weight: 1 },
      { name: 'React', category: 'Frontend', tags: [], weight: 1 },
    ];
    const { container } = render(<ResumeTemplate mapping={m} />);
    const skillsText = container.querySelector('.resume-template__skills')!.textContent ?? '';
    expect(skillsText).toContain('Go');
    expect(skillsText).toContain('Java');
    expect(skillsText).toContain('React');
    // Category lines: "Frontend: React", with parser-internal labels left off.
    expect(skillsText).not.toContain('parsed');
    expect(skillsText).not.toContain('general');
    expect(skillsText).toContain('Frontend');
    // The one-run layout labels each skill instead.
    const inline = render(
      <ResumeTemplate mapping={{ ...m, presentation: { skillLayout: 'inline' } }} />,
    ).container.querySelectorAll('.resume-template__skills');
    const inlineText = inline[inline.length - 1]!.textContent ?? '';
    expect(inlineText).toContain('(Frontend)');
    expect(inlineText).not.toContain('(parsed)');
  });

  it('renders saved colors, alignment, and section order without editor controls', () => {
    const m = mapping();
    m.presentation = {
      accentColor: '#dc2626',
      textColor: '#172554',
      headerAlignment: 'right',
      sectionOrder: ['skills', 'summary'],
      sectionAlignments: { summary: 'center' },
    };
    const { container } = render(<ResumeTemplate mapping={m} />);
    const root = container.querySelector('.resume-template') as HTMLElement;
    const header = container.querySelector('.resume-template__header') as HTMLElement;
    const summary = Array.from(container.querySelectorAll('.resume-template__section')).find(
      (section) => section.querySelector('h2')?.textContent === 'Summary',
    ) as HTMLElement;
    expect(root.style.getPropertyValue('--rt-accent')).toBe('#dc2626');
    expect(root.style.getPropertyValue('--rs-text')).toBe('#172554');
    expect(header.style.textAlign).toBe('right');
    expect(summary.style.textAlign).toBe('center');
    const headings = Array.from(container.querySelectorAll('.resume-template__section h2')).map(
      (heading) => heading.textContent,
    );
    expect(headings.slice(0, 2)).toEqual(['Skills', 'Summary']);
    expect(container.querySelector('[contenteditable]')).toBeNull();
    expect(container.querySelector('.resume-template--editable')).toBeNull();
  });

  it('uses stable resumeTargetKey values on reorderable editor rows', () => {
    const editor = {
      onSelect: vi.fn(),
      onCommit: vi.fn(),
      onDragStart: vi.fn(),
      onDrop: vi.fn(),
    };
    const { container } = render(<ResumeTemplate mapping={mapping()} editor={editor} />);
    expect(container.querySelector('[data-resume-target="item:skills:0"]')).not.toBeNull();
    expect(container.querySelector('[data-resume-target="item:experience:0"]')).not.toBeNull();
    expect(container.querySelector('[data-resume-target="bullet:experience:0:0"]')).not.toBeNull();
  });

  it('supports the 8 templates, skillLayout chips, and X-Ray diagnostic lens', () => {
    const m = mapping();
    m.templateId = 'faang';
    m.presentation = { skillLayout: 'chips' };
    m.experience[0]!.bullets = [
      {
        text: 'Helped build a passionate Go service that cut p99 latency by 45% across 120 nodes.',
        tags: [],
      },
    ];
    const { container } = render(<ResumeTemplate mapping={m} interactive xrayMode />);
    const root = container.querySelector('.resume-template') as HTMLElement;
    expect(root.dataset.resumeSkillLayout).toBe('chips');
    expect(root.dataset.resumeXray).toBe('true');
    expect(container.querySelector('.resume-template__skills--chips')).not.toBeNull();
    expect(container.querySelector('[data-xray="metric"]')).not.toBeNull();
    expect(container.querySelector('[data-xray="weak"]')).not.toBeNull();
    expect(container.querySelector('[data-xray="buzzword"]')).not.toBeNull();
  });
});

function classicSerifMapping(): ResumeMapping {
  return {
    templateId: 'classic-serif',
    contact: {
      name: 'Jordan Rivera',
      headline: 'Senior Software Development Engineer',
      tagline: 'Java Full Stack | Product Delivery | React | AWS',
      email: 'jordan@example.com',
      phone: '+1 555 0100',
      location: 'Berwyn, IL',
      links: ['linearbits.com'],
    },
    summary: 'Senior engineer shipping enterprise applications.',
    skills: [
      { name: 'Java', category: 'Full Stack Development', tags: [], weight: 1 },
      { name: 'Go', category: 'Backend and Data', tags: [], weight: 1 },
      { name: 'React', category: 'full stack development', tags: [], weight: 1 },
      { name: 'Agile', category: 'parsed', tags: [], weight: 1 },
      { name: 'Kanban', category: '', tags: [], weight: 1 },
    ],
    experience: [
      {
        company: 'Arity (Allstate)',
        role: 'Senior Software Engineer',
        location: 'Chicago, IL',
        start: 'April 2018',
        end: 'June 2026',
        bullets: [{ text: 'Owned delivery from requirements to production.', tags: [] }],
      },
    ],
    projects: [
      {
        name: 'LinearBits',
        role: 'Independent Product Development',
        link: 'www.linearbits.com',
        tags: ['React', 'Go', 'PostgreSQL'],
        bullets: [{ text: 'Built a coding interview preparation platform.', tags: [] }],
      },
    ],
    education: [
      {
        degree: 'M.S., Computer Science',
        school: 'Maharishi University of Management',
        location: 'Fairfield, IA',
        start: '',
        end: '2017',
        details: '',
      },
    ],
    certifications: [],
    presentation: { sectionTitles: { projects: 'Selected Product Development' } },
  };
}

describe('Classic Serif template', () => {
  it('is offered in the template catalog', () => {
    expect(RESUME_TEMPLATES.find((template) => template.id === 'classic-serif')).toMatchObject({
      label: 'Classic Serif',
    });
  });

  it('reproduces the serif header, meta lines, category skills, and one-line education', () => {
    const { container } = render(<ResumeTemplate mapping={classicSerifMapping()} />);
    const text = (selector: string) =>
      Array.from(container.querySelectorAll(selector)).map((node) => node.textContent);

    // Times for the name and headings (through the look's variables), Arial for the body.
    const root = container.querySelector('.resume-template') as HTMLElement;
    expect(root.style.getPropertyValue('--rs-name-font')).toContain('Times New Roman');
    expect(root.style.getPropertyValue('--rs-heading-font')).toContain('Times New Roman');
    expect(root.style.fontFamily).toContain('Arial');
    expect(text('.resume-template__headline')).toEqual(['Senior Software Development Engineer']);
    expect(text('.resume-template__tagline')).toEqual([
      'Java Full Stack | Product Delivery | React | AWS',
    ]);
    expect(text('.resume-template__contact')).toEqual([
      'Berwyn, IL | +1 555 0100 | jordan@example.com | linearbits.com',
    ]);
    expect(container.querySelector('.resume-template__links')).toBeNull();
    expect(text('.resume-template__section-title')).toContain('Selected Product Development');

    expect(text('.resume-template__project-name')).toEqual([
      'LinearBits | Independent Product Development',
    ]);
    expect(text('.resume-template__entry .resume-template__dates')).toContain(
      'www.linearbits.com | React, Go, PostgreSQL',
    );
    expect(text('.resume-template__role')).toEqual(['Senior Software Engineer']);
    expect(text('.resume-template__company')).toEqual([
      'Arity (Allstate) | Chicago, IL | April 2018 - June 2026',
    ]);

    // Categories group case-insensitively; parser labels and blanks share a plain line.
    expect(text('.resume-template__skill-line')).toEqual([
      'Full Stack Development: Java, React',
      'Backend and Data: Go',
      'Agile, Kanban',
    ]);
    expect(text('.resume-template__skill-category')).toEqual([
      'Full Stack Development:',
      'Backend and Data:',
    ]);

    expect(text('.resume-template__education-line')).toEqual([
      'M.S., Computer Science | Maharishi University of Management | Fairfield, IA | 2017',
    ]);
    expect(text('.resume-template__education-degree')).toEqual(['M.S., Computer Science']);
  });

  it('edits the new fields in place and renames a shared skill category in one commit', () => {
    const onCommit = vi.fn();
    const onCommitMany = vi.fn();
    const editor: ResumeTemplateEditor = { onSelect: vi.fn(), onCommit, onCommitMany };
    const { container } = render(
      <ResumeTemplate mapping={classicSerifMapping()} editor={editor} />,
    );
    const field = (path: string) =>
      container.querySelector(`[data-resume-field="${path}"]`) as HTMLElement;

    expect(field('contact.headline').textContent).toBe('Senior Software Development Engineer');
    expect(field('contact.tagline').textContent).toBe(
      'Java Full Stack | Product Delivery | React | AWS',
    );
    expect(field('projects.0.role').textContent).toBe('Independent Product Development');

    field('contact.headline').textContent = 'Staff Engineer';
    fireEvent.blur(field('contact.headline'));
    expect(onCommit).toHaveBeenCalledWith(['contact', 'headline'], 'Staff Engineer');

    const category = field('skills.0.category');
    category.textContent = 'Full Stack';
    fireEvent.blur(category);
    expect(onCommitMany).toHaveBeenCalledWith([
      { path: ['skills', 0, 'category'], value: 'Full Stack' },
      { path: ['skills', 2, 'category'], value: 'Full Stack' },
    ]);
  });
});

describe('headline, tagline, and project role in every template', () => {
  it.each(RESUME_TEMPLATES.map((template) => template.id))('%s prints them', (templateId) => {
    const m = classicSerifMapping();
    m.templateId = templateId;
    const { container } = render(<ResumeTemplate mapping={m} />);

    expect(container.querySelector('.resume-template__headline')?.textContent).toBe(
      'Senior Software Development Engineer',
    );
    expect(container.querySelector('.resume-template__tagline')?.textContent).toBe(
      'Java Full Stack | Product Delivery | React | AWS',
    );
    expect(container.querySelector('.resume-template__project-name')?.textContent).toContain(
      'Independent Product Development',
    );
  });

  it('leaves no empty headline or tagline lines when they are unset', () => {
    const { container } = render(<ResumeTemplate mapping={mapping()} />);
    expect(container.querySelector('.resume-template__headline')).toBeNull();
    expect(container.querySelector('.resume-template__tagline')).toBeNull();
  });

  it('offers headline, tagline, and project role placeholders on the editable canvas', () => {
    const m = mapping();
    m.projects = [{ name: 'Compiler Lab', tags: [], bullets: [] }];
    const editor: ResumeTemplateEditor = { onSelect: vi.fn(), onCommit: vi.fn() };
    const { container } = render(<ResumeTemplate mapping={m} editor={editor} />);
    for (const path of ['contact.headline', 'contact.tagline', 'projects.0.role']) {
      expect(container.querySelector(`[data-resume-field="${path}"]`)).not.toBeNull();
    }
  });
});

describe('Your original template', () => {
  const measured = (): ResumeMapping => ({
    ...mapping(),
    templateId: 'original',
    presentation: {
      fontFamily: 'sans',
      fontScale: 1,
      headingStyle: 'rule',
      accentColor: '#1f4e79',
      sourceStyle: {
        bodyFont: 'Calibri',
        bodyFamily: 'sans',
        bodySize: 10.5,
        headingFont: 'Cambria',
        headingFamily: 'serif',
        headingSize: 12,
        headingCase: 'upper',
        headingColor: '#1f4e79',
        headingRule: true,
        nameSize: 22,
        bulletGlyph: '▪',
        contactSeparator: '|',
        marginInches: 0.6,
      },
    },
  });

  it('is only offered when the upload’s look was measured', () => {
    expect(availableResumeTemplates(mapping()).some((t) => t.id === 'original')).toBe(false);
    expect(availableResumeTemplates(measured()).some((t) => t.id === 'original')).toBe(true);
  });

  it('draws the measured faces, sizes and contact line', () => {
    const m = measured();
    m.contact = { ...m.contact, phone: '555 0100', links: ['github.com/ada'] };
    const { container } = render(<ResumeTemplate mapping={m} />);
    const page = container.querySelector('.resume-template') as HTMLElement;
    expect(page.dataset.resumeTemplate).toBe('original');
    expect(page.style.fontFamily).toContain('Calibri');
    expect(page.style.getPropertyValue('--rs-heading-font')).toContain('Cambria');
    expect(page.style.getPropertyValue('--rs-name-size')).toBe('22pt');
    expect(page.style.getPropertyValue('--rs-bullet')).toBe('"▪"');
    expect(page.style.padding).toBe('0.6in');
    expect(container.querySelector('.resume-template__contact')?.textContent).toBe(
      'ada@example.com | 555 0100 | github.com/ada',
    );
    expect(container.querySelector('.resume-template__links')).toBeNull();
  });
});

describe('the twenty-template catalog on the page', () => {
  it('offers the public templates to everyone and the rest to staff', () => {
    const everyone = availableResumeTemplates(mapping()).map((t) => t.id);
    const staff = availableResumeTemplates(mapping(), { staff: true }).map((t) => t.id);
    expect(everyone).toHaveLength(12);
    expect(staff).toHaveLength(20);
    expect(everyone).not.toContain('atlas');
    // The template a résumé already uses always shows, released or not.
    expect(
      availableResumeTemplates({ ...mapping(), templateId: 'atlas' }).map((t) => t.id),
    ).toContain('atlas');
  });

  it('draws a side panel after the story in the markup, holding its sections', () => {
    const { container } = render(
      <ResumeTemplate mapping={{ ...mapping(), templateId: 'atlas' }} />,
    );
    const columns = container.querySelector('.resume-template__columns') as HTMLElement;
    expect(columns.dataset.side).toBe('left');
    const [main, side] = Array.from(columns.children);
    expect(main!.className).toContain('resume-template__main');
    expect(side!.tagName).toBe('ASIDE');
    const sectionIds = (node: Element) =>
      Array.from(node.querySelectorAll('[data-resume-section-id]')).map((n) =>
        n.getAttribute('data-resume-section-id'),
      );
    expect(sectionIds(side!)).toContain('skills');
    expect(sectionIds(main!)).toContain('experience');
    expect(sectionIds(main!)).not.toContain('skills');
  });

  it('leads Ivy League entries with the firm and its place, then the role and dates', () => {
    const { container } = render(<ResumeTemplate mapping={{ ...mapping(), templateId: 'ivy' }} />);
    const entry = container.querySelector(
      '[data-resume-section-id="experience"] .resume-template__entry',
    )!;
    const lines = Array.from(entry.querySelectorAll('.resume-template__entry-line'));
    expect(lines).toHaveLength(2);
    expect(lines[0]!.querySelector('.resume-template__firm')).not.toBeNull();
    expect(lines[1]!.querySelector('.resume-template__role')).not.toBeNull();
    expect(lines[1]!.querySelector('.resume-template__dates')).not.toBeNull();
  });

  it('marks each template’s structure for the stylesheet', () => {
    const root = (templateId: string) =>
      render(<ResumeTemplate mapping={{ ...mapping(), templateId }} />).container.querySelector(
        '.resume-template',
      ) as HTMLElement;
    expect(root('horizon').dataset).toMatchObject({ rtHeader: 'band', rtHeading: 'rule' });
    expect(root('swiss').dataset).toMatchObject({ rtLayout: 'gutter', rtHeader: 'split' });
    expect(root('timeline').dataset).toMatchObject({ rtDates: 'timeline' });
    expect(root('bold').dataset).toMatchObject({ rtHeading: 'numbered' });
  });
});

describe('Ivy League education', () => {
  it('leads with the school and its place, then the degree and dates', () => {
    const m: ResumeMapping = {
      ...mapping(),
      templateId: 'ivy',
      education: [
        {
          school: 'University of Illinois',
          degree: 'BSc Computer Science',
          location: 'Urbana, IL',
          start: '2013',
          end: '2017',
          details: '',
        },
      ],
    };
    const { container } = render(<ResumeTemplate mapping={m} />);
    const entry = container.querySelector(
      '[data-resume-section-id="education"] .resume-template__entry',
    )!;
    expect(entry.textContent).toContain('University of Illinois');
    const lines = Array.from(entry.querySelectorAll('.resume-template__entry-line'));
    expect(lines).toHaveLength(2);
    expect(lines[0]!.querySelector('.resume-template__firm')).not.toBeNull();
    expect(lines[1]!.querySelector('.resume-template__dates')).not.toBeNull();
  });
});
