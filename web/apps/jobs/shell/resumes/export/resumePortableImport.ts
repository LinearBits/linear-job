import type {
  ResumeEducation,
  ResumeExperience,
  ResumeMapping,
  ResumeProject,
  ResumeSkill,
} from '../data/resumesApi';
import { resumeMarkdown } from './resumeMarkdown';
import { resumePlainText } from './resumePlainText';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function emptyContact(overrides?: Partial<ResumeMapping['contact']>): ResumeMapping['contact'] {
  return {
    name: '',
    email: '',
    phone: '',
    location: '',
    links: [],
    ...overrides,
  };
}

/**
 * Exports a clean, standalone, single-file HTML document suitable for archiving,
 * browser printing, or embedding without external CSS dependencies.
 */
export function resumeStandaloneHtml(
  mapping: ResumeMapping,
  title: string,
  opts?: { redactContact?: boolean },
): string {
  const effective: ResumeMapping = opts?.redactContact
    ? {
        ...mapping,
        contact: emptyContact({
          name: mapping.contact?.name ?? 'Candidate',
          ...(mapping.contact?.headline ? { headline: mapping.contact.headline } : {}),
          ...(mapping.contact?.tagline ? { tagline: mapping.contact.tagline } : {}),
        }),
      }
    : mapping;
  const plain = resumePlainText(effective);
  const md = resumeMarkdown(effective);
  const lines = plain.split('\n');
  const htmlBody = lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return '<div class="spacer"></div>';
      if (/^[A-Z0-9 &/]{4,}$/.test(trimmed) && trimmed.length <= 42) {
        return `<h2>${escapeHtml(trimmed)}</h2>`;
      }
      if (trimmed.startsWith('• ') || trimmed.startsWith('- ')) {
        return `<p class="bullet">${escapeHtml(trimmed)}</p>`;
      }
      return `<p>${escapeHtml(trimmed)}</p>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title || mapping.contact?.name || 'Resume')}</title>
<meta name="generator" content="LinearBits Resume Studio" />
<!-- Markdown source:\n${md.replaceAll('-->', '--&gt;')}\n-->
<style>
  body { font-family: Georgia, "Times New Roman", serif; color: #111827; max-width: 8.5in; margin: 0.6in auto; padding: 0 0.5in; line-height: 1.45; font-size: 11pt; }
  h2 { font-family: system-ui, -apple-system, sans-serif; font-size: 10pt; letter-spacing: 0.12em; text-transform: uppercase; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; margin: 16px 0 6px; color: #1e293b; }
  p { margin: 3px 0; }
  p.bullet { padding-left: 14px; text-indent: -10px; }
  .spacer { height: 6px; }
  @media print { body { margin: 0; padding: 0.5in; } }
</style>
</head>
<body>
${htmlBody}
</body>
</html>
`;
}

/**
 * Parses an open JSON Resume (`https://jsonresume.org/schema/`) file into
 * LinearBits' canonical `ResumeMapping`.
 */
export function parseJsonResumeImport(rawText: string): {
  title: string;
  mapping: ResumeMapping;
} | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const doc = parsed as Record<string, unknown>;
  const basics =
    doc.basics && typeof doc.basics === 'object' ? (doc.basics as Record<string, unknown>) : null;

  // Also accept direct LinearBits ResumeMapping JSON exports.
  if (!basics && (doc.contact || doc.experience || doc.skills)) {
    const direct = doc as unknown as ResumeMapping;
    return {
      title: direct.contact?.name ? `${direct.contact.name} — Resume` : 'Imported Resume',
      mapping: direct,
    };
  }

  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const loc =
    basics?.location && typeof basics.location === 'object'
      ? (basics.location as Record<string, unknown>)
      : null;
  const locationText = loc
    ? [str(loc.city), str(loc.region), str(loc.countryCode)].filter(Boolean).join(', ')
    : str(basics?.location);
  const profiles = Array.isArray(basics?.profiles) ? basics.profiles : [];
  const links = [
    str(basics?.url),
    ...profiles.map((p) =>
      p && typeof p === 'object' ? str((p as Record<string, unknown>).url) : '',
    ),
  ].filter(Boolean);

  const work = Array.isArray(doc.work) ? doc.work : [];
  const experience: ResumeExperience[] = work
    .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
    .map((w) => {
      const highlights = Array.isArray(w.highlights) ? w.highlights : [];
      const summary = str(w.summary);
      const bullets = [
        ...highlights.map((h) => ({ text: str(h), tags: [] as string[] })).filter((b) => b.text),
        ...(highlights.length === 0 && summary ? [{ text: summary, tags: [] as string[] }] : []),
      ];
      return {
        company: str(w.name) || str(w.company),
        role: str(w.position),
        ...(str(w.location) ? { location: str(w.location) } : {}),
        start: str(w.startDate),
        end: str(w.endDate) || 'Present',
        bullets,
      };
    });

  const rawSkills = Array.isArray(doc.skills) ? doc.skills : [];
  const skills: ResumeSkill[] = [];
  for (const s of rawSkills) {
    if (!s || typeof s !== 'object') continue;
    const rec = s as Record<string, unknown>;
    const cat = str(rec.name);
    const kws = Array.isArray(rec.keywords) ? rec.keywords.map(str).filter(Boolean) : [];
    if (kws.length > 0) {
      for (const kw of kws) skills.push({ name: kw, category: cat, tags: [], weight: 1 });
    } else if (cat) {
      skills.push({ name: cat, category: '', tags: [], weight: 1 });
    }
  }

  const rawEdu = Array.isArray(doc.education) ? doc.education : [];
  const education: ResumeEducation[] = rawEdu
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    .map((e) => ({
      school: str(e.institution),
      degree: [str(e.studyType), str(e.area)].filter(Boolean).join(' in '),
      start: str(e.startDate),
      end: str(e.endDate),
      details: str(e.score) ? `GPA: ${str(e.score)}` : '',
    }));

  const rawProj = Array.isArray(doc.projects) ? doc.projects : [];
  const projects: ResumeProject[] = rawProj
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .map((p) => {
      const highlights = Array.isArray(p.highlights) ? p.highlights : [];
      const desc = str(p.description);
      return {
        name: str(p.name),
        link: str(p.url),
        tags: [],
        bullets: [
          ...highlights.map((h) => ({ text: str(h), tags: [] as string[] })).filter((b) => b.text),
          ...(desc && highlights.length === 0 ? [{ text: desc, tags: [] as string[] }] : []),
        ],
      };
    });

  const name = str(basics?.name);
  const label = str(basics?.label);
  return {
    title: name ? `${name}${label ? ` — ${label}` : ''}` : 'Imported JSON Resume',
    mapping: {
      contact: emptyContact({
        name,
        ...(label ? { headline: label } : {}),
        email: str(basics?.email),
        phone: str(basics?.phone),
        location: locationText,
        links,
      }),
      summary: str(basics?.summary),
      skills,
      experience,
      projects,
      education,
      certifications: [],
    },
  };
}

/**
 * Lightweight structured Markdown résumé parser for `.md` imports.
 */
export function parseMarkdownResumeImport(
  rawText: string,
  fallbackTitle = 'Imported Markdown Resume',
): { title: string; mapping: ResumeMapping } {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let name = '';
  let headline = '';
  let email = '';
  let section: 'header' | 'summary' | 'skills' | 'experience' | 'projects' | 'education' = 'header';
  const summaryLines: string[] = [];
  const skills: ResumeSkill[] = [];
  const experience: ResumeExperience[] = [];
  const projects: ResumeProject[] = [];
  const education: ResumeEducation[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('# ') && !name) {
      name = line.slice(2).trim();
      continue;
    }
    if (line.startsWith('## ')) {
      const heading = line.slice(3).trim().toLowerCase();
      if (heading.includes('summary') || heading.includes('profile')) section = 'summary';
      else if (heading.includes('skill')) section = 'skills';
      else if (heading.includes('experience') || heading.includes('work')) section = 'experience';
      else if (heading.includes('project')) section = 'projects';
      else if (heading.includes('education')) section = 'education';
      continue;
    }
    if (section === 'header') {
      const mail = line.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (mail) email = mail[0];
      else if (!headline && !line.startsWith('http')) headline = line.replace(/[*_`]/g, '');
      continue;
    }
    if (section === 'summary') {
      summaryLines.push(line);
      continue;
    }
    if (section === 'skills') {
      const cleaned = line.replace(/^[-*•]\s*/, '');
      const parts = cleaned.includes(':') ? cleaned.split(':').slice(1).join(':') : cleaned;
      const cat = cleaned.includes(':')
        ? (cleaned.split(':')[0]?.replace(/[*_]/g, '').trim() ?? '')
        : '';
      for (const item of parts.split(/[,|•]/)) {
        const s = item.trim();
        if (s) skills.push({ name: s, category: cat, tags: [], weight: 1 });
      }
      continue;
    }
    if (section === 'experience') {
      if (
        line.startsWith('### ') ||
        (!line.startsWith('- ') && !line.startsWith('* ') && experience.length === 0)
      ) {
        const heading = line.replace(/^###\s*/, '').replace(/\*\*/g, '');
        const [rolePart, companyPart] = heading.split(/\s+@\s+|\s+—\s+|\s+at\s+/i);
        experience.push({
          role: (rolePart ?? heading).trim(),
          company: (companyPart ?? '').trim(),
          start: '',
          end: '',
          bullets: [],
        });
      } else if (line.startsWith('- ') || line.startsWith('* ')) {
        const current = experience[experience.length - 1];
        if (current) {
          current.bullets = [...(current.bullets ?? []), { text: line.slice(2).trim(), tags: [] }];
        }
      }
      continue;
    }
    if (section === 'projects') {
      if (line.startsWith('### ')) {
        projects.push({
          name: line.slice(4).replace(/\*\*/g, '').trim(),
          tags: [],
          bullets: [],
        });
      } else if (line.startsWith('- ') || line.startsWith('* ')) {
        const current = projects[projects.length - 1];
        if (current) {
          current.bullets = [...(current.bullets ?? []), { text: line.slice(2).trim(), tags: [] }];
        }
      }
      continue;
    }
    if (section === 'education') {
      const cleaned = line.replace(/^[-*•]\s*/, '').replace(/\*\*/g, '');
      const [degree, school] = cleaned.split(/\s+—\s+|\s+-\s+/);
      education.push({
        degree: (degree ?? cleaned).trim(),
        school: (school ?? '').trim(),
        start: '',
        end: '',
        details: '',
      });
    }
  }

  return {
    title: name ? `${name} — Resume` : fallbackTitle,
    mapping: {
      contact: emptyContact({
        name,
        ...(headline ? { headline } : {}),
        email,
      }),
      summary: summaryLines.join(' '),
      skills,
      experience,
      projects,
      education,
      certifications: [],
    },
  };
}
