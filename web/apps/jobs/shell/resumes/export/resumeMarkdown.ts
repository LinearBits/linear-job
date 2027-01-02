import {
  certList,
  RESUME_SECTION_IDS,
  type ResumeBullet,
  type ResumeMapping,
  type ResumeSectionId,
} from '../data/resumesApi';
import { bulletList } from '../resumeEditorHelpers';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';

/**
 * Two portable formats beside PDF/DOCX: Markdown (a README, a gist, a personal
 * site) and JSON Resume (https://jsonresume.org/schema — the open standard
 * other résumé tools import). Both honor the résumé's hidden sections and
 * its section order.
 */

function clean(value: string | undefined | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function visibleOrder(mapping: ResumeMapping): ResumeSectionId[] {
  const known = new Set<string>(RESUME_SECTION_IDS);
  const chosen = [...new Set(mapping.presentation?.sectionOrder ?? [])].filter(
    (id): id is ResumeSectionId => known.has(id),
  );
  const hidden = new Set(mapping.presentation?.hiddenSections ?? []);
  return [...chosen, ...RESUME_SECTION_IDS.filter((id) => !chosen.includes(id))].filter(
    (id) => !hidden.has(id),
  );
}

function sectionTitle(mapping: ResumeMapping, id: ResumeSectionId): string {
  const custom = clean(mapping.presentation?.sectionTitles?.[id]);
  if (custom) return custom;
  return id.charAt(0).toUpperCase() + id.slice(1);
}

function mdEscape(text: string): string {
  return text.replace(/([\\`*_[\]#<>|])/g, '\\$1');
}

function range(start: string | undefined, end: string | undefined, current?: boolean): string {
  const from = clean(start);
  const to = current ? 'Present' : clean(end);
  if (from && to) return `${from} – ${to}`;
  return from || to;
}

function linkLabel(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
}

function href(url: string): string {
  const trimmed = clean(url);
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return /^https?:/i.test(trimmed) ? trimmed : '';
  }
  return `https://${trimmed}`;
}

function mdLink(label: string, url: string): string {
  const safe = href(url);
  return safe ? `[${mdEscape(label)}](${safe})` : mdEscape(label);
}

function texHref(url: string, label: string): string {
  const safe = href(url);
  if (!safe) return texEscape(label);
  const escapedUrl = safe
    .replace(/\\/g, '%5C')
    .replace(/%/g, '\\%')
    .replace(/#/g, '\\#')
    .replace(/\{/g, '%7B')
    .replace(/\}/g, '%7D')
    .replace(/\s+/g, '%20');
  return `\\href{${escapedUrl}}{${texEscape(label)}}`;
}

export function resumeMarkdown(mapping: ResumeMapping): string {
  const out: string[] = [];
  const contact = mapping.contact ?? { name: '', email: '', phone: '', location: '', links: [] };
  out.push(`# ${mdEscape(clean(contact.name) || 'Résumé')}`);
  const headline = clean(contact.headline);
  const tagline = clean(contact.tagline);
  if (headline || tagline) {
    // A hard line break keeps the headline and tagline together under the name.
    out.push(
      '',
      [headline ? `**${mdEscape(headline)}**` : '', mdEscape(tagline)].filter(Boolean).join('  \n'),
    );
  }
  const reach = [
    clean(contact.email) ? `[${clean(contact.email)}](mailto:${clean(contact.email)})` : '',
    mdEscape(clean(contact.phone)),
    mdEscape(clean(contact.location)),
    ...(contact.links ?? [])
      .map(clean)
      .filter(Boolean)
      .map((link) => mdLink(linkLabel(link), link)),
  ].filter(Boolean);
  if (reach.length) out.push('', reach.join(' · '));

  for (const id of visibleOrder(mapping)) {
    const body = sectionMarkdown(mapping, id);
    if (!body) continue;
    out.push('', `## ${mdEscape(sectionTitle(mapping, id))}`, '', body);
  }
  return `${out.join('\n').trim()}\n`;
}

function bullets(
  items:
    | readonly (ResumeBullet | { text: string } | string | null | undefined)[]
    | undefined
    | null,
): string[] {
  return (items ?? [])
    .map((b) => clean(typeof b === 'string' ? b : (b as { text: string })?.text))
    .filter(Boolean)
    .map((text) => `- ${mdEscape(text)}`);
}

function sectionMarkdown(mapping: ResumeMapping, id: ResumeSectionId): string {
  switch (id) {
    case 'summary':
      return mdEscape(clean(mapping.summary));
    case 'skills': {
      const groups = new Map<string, string[]>();
      for (const skill of mapping.skills ?? []) {
        const name = clean(typeof skill === 'string' ? skill : skill.name);
        if (!name) continue;
        const raw = typeof skill === 'string' ? '' : clean(skill.category);
        const category = !raw || /^(parsed|general)$/i.test(raw) ? '' : raw;
        groups.set(category, [...(groups.get(category) ?? []), name]);
      }
      if (groups.size === 0) return '';
      if (groups.size === 1 && groups.has('')) return mdEscape((groups.get('') ?? []).join(', '));
      return [...groups]
        .map(([category, names]) =>
          category
            ? `- **${mdEscape(category)}:** ${mdEscape(names.join(', '))}`
            : `- ${mdEscape(names.join(', '))}`,
        )
        .join('\n');
    }
    case 'experience':
      return (mapping.experience ?? [])
        .filter((entry) => clean(entry.role) || clean(entry.company))
        .map((entry) => {
          const heading = [clean(entry.role), clean(entry.company)].filter(Boolean).join(' — ');
          const meta = [range(entry.start, entry.end, entry.current), clean(entry.location)]
            .filter(Boolean)
            .join(' · ');
          return [
            `### ${mdEscape(heading)}`,
            ...(meta ? [`*${mdEscape(meta)}*`] : []),
            '',
            ...bullets(entry.bullets),
          ]
            .join('\n')
            .trim();
        })
        .join('\n\n');
    case 'projects':
      return (mapping.projects ?? [])
        .filter((project) => clean(project.name))
        .map((project) => {
          const name = clean(project.name);
          const link = clean(project.link);
          const role = clean(project.role);
          const heading = `### ${link ? mdLink(name, link) : mdEscape(name)}${
            role ? ` — ${mdEscape(role)}` : ''
          }`;
          const tags = (project.tags ?? []).map(clean).filter(Boolean);
          return [
            heading,
            ...(tags.length ? [`*${mdEscape(tags.join(', '))}*`] : []),
            '',
            ...bullets(project.bullets),
          ]
            .join('\n')
            .trim();
        })
        .join('\n\n');
    case 'education':
      return (mapping.education ?? [])
        .filter((entry) => clean(entry.school) || clean(entry.degree))
        .map((entry) => {
          const heading = [clean(entry.degree), clean(entry.school)].filter(Boolean).join(' — ');
          const meta = [range(entry.start, entry.end), clean(entry.location)]
            .filter(Boolean)
            .join(' · ');
          const details = clean(entry.details);
          return [
            `### ${mdEscape(heading)}`,
            ...(meta ? [`*${mdEscape(meta)}*`] : []),
            ...(details ? ['', mdEscape(details)] : []),
          ].join('\n');
        })
        .join('\n\n');
    case 'certifications':
      return certList(mapping.certifications)
        .filter((cert) => clean(cert.name))
        .map((cert) => {
          const name = clean(cert.url)
            ? mdLink(clean(cert.name), clean(cert.url))
            : mdEscape(clean(cert.name));
          const meta = [clean(cert.issuer), clean(cert.date)].filter(Boolean).join(', ');
          return `- ${name}${meta ? ` — ${mdEscape(meta)}` : ''}`;
        })
        .join('\n');
    case 'awards':
    case 'publications':
    case 'languages':
      return (mapping[id] ?? [])
        .map(clean)
        .filter(Boolean)
        .map((item) => `- ${mdEscape(item)}`)
        .join('\n');
    default:
      return '';
  }
}

// ── JSON Resume ──────────────────────────────────────────────────────────────

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

/** JSON Resume dates are ISO 8601 (`2021`, `2021-03`); anything else is dropped. */
export function isoResumeDate(value: string | undefined): string | undefined {
  const text = clean(value).toLowerCase();
  if (!text || /^(present|current|now)$/.test(text)) return undefined;
  let match = text.match(/^([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/);
  if (match && MONTHS[match[1]!]) return `${match[2]}-${MONTHS[match[1]!]}`;
  match = text.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) {
    return `${match[2]}-${match[1]!.padStart(2, '0')}`;
  }
  match = text.match(/^(\d{4})[/.-](\d{1,2})$/);
  if (match && Number(match[2]) >= 1 && Number(match[2]) <= 12) {
    return `${match[1]}-${match[2]!.padStart(2, '0')}`;
  }
  match = text.match(/^(\d{4})$/);
  return match ? match[1] : undefined;
}

function profileNetwork(url: string): string {
  const host = linkLabel(url).split('/')[0]?.toLowerCase() ?? '';
  if (host.includes('linkedin')) return 'LinkedIn';
  if (host.includes('github')) return 'GitHub';
  if (host.includes('gitlab')) return 'GitLab';
  if (host.includes('twitter') || host === 'x.com') return 'X';
  if (host.includes('stackoverflow')) return 'Stack Overflow';
  if (host.includes('medium')) return 'Medium';
  return host || 'Website';
}

type Json = Record<string, unknown>;

function compact<T extends Json>(object: T): T {
  return Object.fromEntries(
    Object.entries(object).filter(([, value]) =>
      Array.isArray(value) ? value.length > 0 : value !== undefined && value !== '',
    ),
  ) as T;
}

export function jsonResume(mapping: ResumeMapping): Json {
  const contact = mapping.contact ?? { name: '', email: '', phone: '', location: '', links: [] };
  const links = (contact.links ?? []).map(clean).filter(Boolean);
  const isProfile = (link: string) =>
    /linkedin|github|gitlab|twitter|x\.com|stackoverflow|medium/i.test(link);
  const site = links.find((link) => !isProfile(link));
  const latestRole = (mapping.experience ?? []).map((e) => clean(e.role)).find(Boolean);
  const headline = clean(contact.headline);

  const skillGroups = new Map<string, string[]>();
  for (const skill of mapping.skills ?? []) {
    const name = clean(skill.name);
    if (!name) continue;
    const raw = clean(skill.category);
    const category = !raw || /^(parsed|general)$/i.test(raw) ? 'Skills' : raw;
    skillGroups.set(category, [...(skillGroups.get(category) ?? []), name]);
  }

  return compact({
    $schema: 'https://raw.githubusercontent.com/jsonresume/resume-schema/v1.0.0/schema.json',
    basics: compact({
      name: clean(contact.name),
      label: headline || latestRole,
      // Not in the core schema (which allows extra properties): the focus line
      // under the headline, kept so a round trip does not lose it.
      tagline: clean(contact.tagline),
      email: clean(contact.email),
      phone: clean(contact.phone),
      url: site ? href(site) || undefined : undefined,
      summary: clean(mapping.summary),
      location: clean(contact.location) ? { address: clean(contact.location) } : undefined,
      profiles: links
        .filter(isProfile)
        .map((link) => ({ network: profileNetwork(link), url: href(link) }))
        .filter((profile) => Boolean(profile.url)),
    }),
    work: (mapping.experience ?? [])
      .filter((entry) => clean(entry.role) || clean(entry.company))
      .map((entry) =>
        compact({
          name: clean(entry.company),
          position: clean(entry.role),
          location: clean(entry.location),
          startDate: isoResumeDate(entry.start),
          endDate: entry.current ? undefined : isoResumeDate(entry.end),
          highlights: bulletList(entry.bullets)
            .map((b) => clean(b.text))
            .filter(Boolean),
        }),
      ),
    education: (mapping.education ?? [])
      .filter((entry) => clean(entry.school) || clean(entry.degree))
      .map((entry) =>
        compact({
          institution: clean(entry.school),
          studyType: clean(entry.degree),
          startDate: isoResumeDate(entry.start),
          endDate: isoResumeDate(entry.end),
          courses: clean(entry.details) ? [clean(entry.details)] : [],
        }),
      ),
    skills: [...skillGroups].map(([name, keywords]) => ({ name, keywords })),
    projects: (mapping.projects ?? [])
      .filter((project) => clean(project.name))
      .map((project) =>
        compact({
          name: clean(project.name),
          roles: clean(project.role) ? [clean(project.role)] : [],
          url: clean(project.link) ? href(clean(project.link)) || undefined : undefined,
          highlights: bulletList(project.bullets)
            .map((b) => clean(b.text))
            .filter(Boolean),
          keywords: (project.tags ?? []).map(clean).filter(Boolean),
        }),
      ),
    certificates: certList(mapping.certifications)
      .filter((cert) => clean(cert.name))
      .map((cert) =>
        compact({
          name: clean(cert.name),
          issuer: clean(cert.issuer),
          date: isoResumeDate(cert.date),
          url: clean(cert.url) ? href(clean(cert.url)) || undefined : undefined,
        }),
      ),
    awards: (mapping.awards ?? [])
      .map(clean)
      .filter(Boolean)
      .map((title) => ({ title })),
    publications: (mapping.publications ?? [])
      .map(clean)
      .filter(Boolean)
      .map((name) => ({ name })),
    languages: (mapping.languages ?? [])
      .map(clean)
      .filter(Boolean)
      .map((language) => ({ language })),
  });
}

/** A safe file stem from the résumé title. */
export function resumeFileStem(title: string): string {
  const stem = clean(title)
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return stem || 'resume';
}

// ── LaTeX (.tex) ─────────────────────────────────────────────────────────────

function texEscape(value: string | undefined | null): string {
  return clean(value)
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function texBullets(
  items:
    | readonly (ResumeBullet | { text: string } | string | null | undefined)[]
    | undefined
    | null,
): string[] {
  const list = (items ?? [])
    .map((b) => clean(typeof b === 'string' ? b : (b as { text: string })?.text))
    .filter(Boolean)
    .map((text) => `  \\item ${texEscape(text)}`);
  return list.length
    ? ['\\begin{itemize}[leftmargin=1.5em,itemsep=2pt,topsep=2pt]', ...list, '\\end{itemize}']
    : [];
}

/**
 * Generates a standalone, ATS-clean single-column LaTeX (.tex) document
 * compatible with pdflatex / Overleaf, respecting hidden sections and order.
 */
export function resumeLatex(mapping: ResumeMapping): string {
  const contact = mapping.contact ?? { name: '', email: '', phone: '', location: '', links: [] };
  const name = texEscape(contact.name) || 'Resume';
  const headline = texEscape(contact.headline);
  const tagline = texEscape(contact.tagline);
  const reach = [
    clean(contact.email)
      ? `\\href{mailto:${clean(contact.email)}}{${texEscape(contact.email)}}`
      : '',
    texEscape(contact.phone),
    texEscape(contact.location),
    ...(contact.links ?? [])
      .map(clean)
      .filter(Boolean)
      .map((link) => texHref(link, linkLabel(link))),
  ].filter(Boolean);

  const lines: string[] = [
    '\\documentclass[10pt,letterpaper]{article}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[margin=0.6in]{geometry}',
    '\\usepackage{enumitem}',
    '\\usepackage[hidelinks]{hyperref}',
    '\\usepackage{titlesec}',
    '\\pagestyle{empty}',
    '\\setlength{\\parindent}{0pt}',
    '\\titleformat{\\section}{\\large\\bfseries\\uppercase}{}{0em}{}[\\titlerule]',
    '\\titlespacing*{\\section}{0pt}{10pt}{6pt}',
    '\\begin{document}',
    '',
    '\\begin{center}',
    `  {\\LARGE \\textbf{${name}}}\\\\`,
  ];

  if (headline) lines.push(`  \\vspace{2pt}{\\normalsize \\textbf{${headline}}}\\\\`);
  if (tagline) lines.push(`  {\\small ${tagline}}\\\\`);
  if (reach.length) lines.push(`  \\vspace{2pt}{\\small ${reach.join(' $\\cdot$ ')}}`);
  lines.push('\\end{center}');

  for (const id of visibleOrder(mapping)) {
    const title = texEscape(sectionTitle(mapping, id));
    const body = sectionLatex(mapping, id);
    if (!body) continue;
    lines.push('', `\\section*{${title}}`, body);
  }

  lines.push('', '\\end{document}', '');
  return lines.join('\n');
}

function sectionLatex(mapping: ResumeMapping, id: ResumeSectionId): string {
  switch (id) {
    case 'summary':
      return texEscape(mapping.summary);
    case 'skills': {
      const groups = new Map<string, string[]>();
      for (const skill of mapping.skills ?? []) {
        const name = clean(typeof skill === 'string' ? skill : skill.name);
        if (!name) continue;
        const raw = typeof skill === 'string' ? '' : clean(skill.category);
        const category = !raw || /^(parsed|general)$/i.test(raw) ? '' : raw;
        groups.set(category, [...(groups.get(category) ?? []), name]);
      }
      if (groups.size === 0) return '';
      if (groups.size === 1 && groups.has('')) {
        return texEscape((groups.get('') ?? []).join(', '));
      }
      const items = [...groups].map(([category, names]) =>
        category
          ? `  \\item \\textbf{${texEscape(category)}:} ${texEscape(names.join(', '))}`
          : `  \\item ${texEscape(names.join(', '))}`,
      );
      return [
        '\\begin{itemize}[leftmargin=1.5em,itemsep=1pt,topsep=2pt]',
        ...items,
        '\\end{itemize}',
      ].join('\n');
    }
    case 'experience':
      return (mapping.experience ?? [])
        .filter((entry) => clean(entry.role) || clean(entry.company))
        .map((entry) => {
          const role = texEscape(entry.role);
          const company = texEscape(entry.company);
          const left = [role ? `\\textbf{${role}}` : '', company].filter(Boolean).join(' --- ');
          const right = texEscape(
            [range(entry.start, entry.end, entry.current), clean(entry.location)]
              .filter(Boolean)
              .join(' | '),
          );
          return [`${left} \\hfill {\\small ${right}}`, ...texBullets(entry.bullets)].join('\n');
        })
        .join('\n\\vspace{6pt}\n');
    case 'projects':
      return (mapping.projects ?? [])
        .filter((project) => clean(project.name))
        .map((project) => {
          const name = texEscape(project.name);
          const role = texEscape(project.role);
          const link = clean(project.link);
          const tags = (project.tags ?? []).map(texEscape).filter(Boolean);
          const head = [
            `\\textbf{${name}}`,
            role ? `\\textit{${role}}` : '',
            link ? texHref(link, linkLabel(link)) : '',
          ]
            .filter(Boolean)
            .join(' --- ');
          return [
            `${head}${tags.length ? ` \\hfill {\\small ${tags.join(', ')}}` : ''}`,
            ...texBullets(project.bullets),
          ].join('\n');
        })
        .join('\n\\vspace{6pt}\n');
    case 'education':
      return (mapping.education ?? [])
        .filter((entry) => clean(entry.school) || clean(entry.degree))
        .map((entry) => {
          const degree = texEscape(entry.degree);
          const school = texEscape(entry.school);
          const left = [degree ? `\\textbf{${degree}}` : '', school].filter(Boolean).join(' --- ');
          const right = texEscape(
            [range(entry.start, entry.end), clean(entry.location)].filter(Boolean).join(' | '),
          );
          const details = texEscape(entry.details);
          return [
            `${left} \\hfill {\\small ${right}}`,
            ...(details ? [`\\\\{\\small ${details}}`] : []),
          ].join('\n');
        })
        .join('\n\\vspace{4pt}\n');
    case 'certifications': {
      const certs = certList(mapping.certifications)
        .filter((cert) => clean(cert.name))
        .map((cert) => {
          const meta = [clean(cert.issuer), clean(cert.date)].filter(Boolean).join(', ');
          return `  \\item \\textbf{${texEscape(cert.name)}}${meta ? ` --- ${texEscape(meta)}` : ''}`;
        });
      return certs.length
        ? [
            '\\begin{itemize}[leftmargin=1.5em,itemsep=1pt,topsep=2pt]',
            ...certs,
            '\\end{itemize}',
          ].join('\n')
        : '';
    }
    case 'awards':
    case 'publications':
    case 'languages': {
      const list = (mapping[id] ?? [])
        .map(clean)
        .filter(Boolean)
        .map((item) => `  \\item ${texEscape(item)}`);
      return list.length
        ? [
            '\\begin{itemize}[leftmargin=1.5em,itemsep=1pt,topsep=2pt]',
            ...list,
            '\\end{itemize}',
          ].join('\n')
        : '';
    }
    default:
      return '';
  }
}

/** Hands the browser a text file to save. */
export function downloadTextFile(filename: string, content: string, type: string): void {
  triggerDownload(new Blob([content], { type }), filename);
}
