import { apiUrl } from '@linearbits/shared/api/request';
import {
  certLabel,
  certList,
  getResumeRecord,
  listResumeRecords,
  type Resume,
  type ResumeMapping,
  type ResumeSummary,
} from '@/platform/api/resumesApi';
import { getResumeAiRoute } from '@jobs/shell/resumes/data/resumesApi';
import type { ParsedResume } from './types';

/**
 * Bidirectional bridge between `/jobs/resume-parser` (`ParsedResume`) and
 * Linear Jobs' PostgreSQL résumé store (`linear_job.resumes`, `/api/resumes`).
 */

export function toJobsResumeMapping(parsed: ParsedResume): ResumeMapping {
  return {
    contact: {
      name: parsed.name.trim(),
      ...(parsed.headline.trim() ? { headline: parsed.headline.trim() } : {}),
      email: parsed.email.trim(),
      phone: parsed.phone.trim(),
      location: parsed.location.trim(),
      links: parsed.links.map((l) => l.trim()).filter(Boolean),
    },
    summary: parsed.summary.trim(),
    skills: parsed.skills
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({
        name,
        category: 'General',
        tags: [],
        weight: 1,
      })),
    experience: parsed.experience.map((exp) => ({
      company: exp.company.trim(),
      role: exp.role.trim(),
      ...(exp.location.trim() ? { location: exp.location.trim() } : {}),
      start: exp.startDate.trim(),
      end: exp.endDate.trim(),
      current: exp.current,
      bullets: exp.highlights
        .map((h) => h.trim())
        .filter(Boolean)
        .map((text) => ({ text, tags: [] })),
    })),
    projects: parsed.projects.map((proj) => ({
      name: proj.name.trim(),
      ...(proj.link.trim() ? { link: proj.link.trim() } : {}),
      tags: proj.technologies.map((t) => t.trim()).filter(Boolean),
      bullets: proj.description.trim() ? [{ text: proj.description.trim(), tags: [] }] : [],
    })),
    education: parsed.education.map((edu) => ({
      school: edu.institution.trim(),
      degree: [edu.degree.trim(), edu.field.trim()].filter(Boolean).join(' in '),
      ...(edu.location?.trim() ? { location: edu.location.trim() } : {}),
      start: edu.startDate.trim(),
      end: edu.endDate.trim(),
      details: '',
    })),
    certifications: parsed.certifications
      .map((c) => c.trim())
      .filter(Boolean)
      .map((name) => ({ name })),
    ...(parsed.awards && parsed.awards.length > 0
      ? { awards: parsed.awards.map((a) => a.trim()).filter(Boolean) }
      : {}),
    ...(parsed.publications && parsed.publications.length > 0
      ? { publications: parsed.publications.map((p) => p.trim()).filter(Boolean) }
      : {}),
    ...(parsed.languages.length > 0
      ? { languages: parsed.languages.map((l) => l.trim()).filter(Boolean) }
      : {}),
  };
}

export function synthesizedResumeText(parsed: ParsedResume): string {
  const lines: string[] = [];
  if (parsed.name) lines.push(parsed.name);
  if (parsed.headline) lines.push(parsed.headline);
  const contactLine = [parsed.email, parsed.phone, parsed.location, ...parsed.links]
    .filter(Boolean)
    .join(' | ');
  if (contactLine) lines.push(contactLine);
  if (parsed.summary) {
    lines.push('', 'SUMMARY', parsed.summary);
  }
  if (parsed.skills.length > 0) {
    lines.push('', 'SKILLS', parsed.skills.join(', '));
  }
  if (parsed.experience.length > 0) {
    lines.push('', 'EXPERIENCE');
    for (const exp of parsed.experience) {
      const dates = [exp.startDate, exp.current ? 'Present' : exp.endDate]
        .filter(Boolean)
        .join(' - ');
      lines.push([exp.role, exp.company, exp.location, dates].filter(Boolean).join(' · '));
      for (const bullet of exp.highlights) {
        if (bullet.trim()) lines.push(`- ${bullet.trim()}`);
      }
    }
  }
  if (parsed.projects.length > 0) {
    lines.push('', 'PROJECTS');
    for (const proj of parsed.projects) {
      lines.push([proj.name, proj.technologies.join(', '), proj.link].filter(Boolean).join(' · '));
      if (proj.description.trim()) lines.push(`- ${proj.description.trim()}`);
    }
  }
  if (parsed.education.length > 0) {
    lines.push('', 'EDUCATION');
    for (const edu of parsed.education) {
      const deg = [edu.degree, edu.field].filter(Boolean).join(' in ');
      const dates = [edu.startDate, edu.endDate].filter(Boolean).join(' - ');
      lines.push([edu.institution, deg, dates].filter(Boolean).join(' · '));
    }
  }
  if (parsed.certifications.length > 0) {
    lines.push('', 'CERTIFICATIONS', ...parsed.certifications.map((c) => `- ${c}`));
  }
  if (parsed.languages.length > 0) {
    lines.push('', 'LANGUAGES', parsed.languages.join(', '));
  }
  return lines.join('\n').trim();
}

export function fromJobsResumeMapping(mapping: ResumeMapping): {
  readonly parsed: ParsedResume;
  readonly plainText: string;
} {
  const contact = mapping.contact ?? {
    name: '',
    email: '',
    phone: '',
    location: '',
    links: [],
  };
  const parsed: ParsedResume = {
    name: contact.name ?? '',
    headline: contact.headline ?? contact.tagline ?? '',
    email: contact.email ?? '',
    phone: contact.phone ?? '',
    location: contact.location ?? '',
    links: Array.isArray(contact.links) ? contact.links.filter(Boolean) : [],
    summary: mapping.summary ?? '',
    skills: (mapping.skills ?? []).map((s) => s.name).filter(Boolean),
    experience: (mapping.experience ?? []).map((exp) => ({
      role: exp.role ?? '',
      company: exp.company ?? '',
      location: exp.location ?? '',
      startDate: exp.start ?? '',
      endDate: exp.end ?? '',
      current: Boolean(exp.current),
      highlights: (exp.bullets ?? []).map((b) => b.text).filter(Boolean),
    })),
    education: (mapping.education ?? []).map((edu) => ({
      institution: edu.school ?? '',
      degree: edu.degree ?? '',
      field: '',
      startDate: edu.start ?? '',
      endDate: edu.end ?? '',
      ...(edu.location ? { location: edu.location } : {}),
    })),
    projects: (mapping.projects ?? []).map((proj) => ({
      name: proj.name ?? '',
      description: (proj.bullets ?? [])
        .map((b) => b.text)
        .filter(Boolean)
        .join(' '),
      technologies: Array.isArray(proj.tags) ? proj.tags.filter(Boolean) : [],
      link: proj.link ?? '',
    })),
    certifications: certList(mapping.certifications).map(certLabel).filter(Boolean),
    languages: Array.isArray(mapping.languages) ? mapping.languages.filter(Boolean) : [],
    ...(Array.isArray(mapping.awards) && mapping.awards.length > 0
      ? { awards: mapping.awards.filter(Boolean) }
      : {}),
    ...(Array.isArray(mapping.publications) && mapping.publications.length > 0
      ? { publications: mapping.publications.filter(Boolean) }
      : {}),
  };
  return {
    parsed,
    plainText: synthesizedResumeText(parsed),
  };
}

export async function listJobsResumeLibrary(): Promise<readonly ResumeSummary[]> {
  const res = await listResumeRecords();
  if (!res.ok) {
    throw new Error(res.error || 'Could not load your Linear Jobs résumés.');
  }
  return res.data ?? [];
}

export async function loadJobsResumeIntoParser(
  id: string,
  signal?: AbortSignal,
): Promise<{
  readonly id: string;
  readonly title: string;
  readonly parsed: ParsedResume;
  readonly plainText: string;
}> {
  const res = await getResumeRecord(id, signal);
  if (!res.ok || !res.data) {
    throw new Error(
      (!res.ok ? res.error : '') || 'Could not load the selected Linear Jobs résumé.',
    );
  }
  const { parsed, plainText } = fromJobsResumeMapping(res.data.mapping);
  return {
    id: res.data.id,
    title: res.data.title || res.data.originalFilename || parsed.name || 'Linear Jobs Résumé',
    parsed,
    plainText,
  };
}

export async function saveParsedResumeToJobsLibrary(input: {
  readonly title: string;
  readonly parsed: ParsedResume;
  readonly resumeText?: string;
  readonly existingResumeId?: string;
}): Promise<Resume> {
  const cleanTitle = (input.title.trim() || input.parsed.name.trim() || 'Parsed Résumé').slice(
    0,
    120,
  );
  const mapping = toJobsResumeMapping(input.parsed);

  if (input.existingResumeId) {
    const updateRes = await fetch(
      apiUrl(`/api/resumes/${encodeURIComponent(input.existingResumeId)}`),
      {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: cleanTitle, mapping }),
      },
    );
    if (!updateRes.ok) {
      const payload = (await updateRes.json().catch(() => null)) as { error?: string } | null;
      throw new Error(payload?.error || `Failed to update résumé (${updateRes.status})`);
    }
    return (await updateRes.json()) as Resume;
  }

  // A new library entry sends the résumé text as a file. An edit above only
  // saves the mapping the owner has already reviewed.
  const route = await getResumeAiRoute();
  if (!route.ok) throw new Error(route.error);
  if (!route.data.available || !['byok', 'platform'].includes(route.data.source)) {
    throw new Error('Connect an AI key in Settings → AI before importing a résumé.');
  }

  const textBody = (input.resumeText?.trim() || synthesizedResumeText(input.parsed)).trim();
  const form = new FormData();
  const blob = new Blob([textBody || cleanTitle], { type: 'text/plain' });
  form.append('file', blob, `${cleanTitle.replace(/[^A-Za-z0-9._-]+/g, '_') || 'resume'}.txt`);
  form.append('title', cleanTitle);
  form.append('isPublic', 'false');

  const createRes = await fetch(apiUrl('/api/resumes'), {
    method: 'POST',
    credentials: 'include',
    body: form,
  });
  if (!createRes.ok) {
    const payload = (await createRes.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error || `Failed to create résumé (${createRes.status})`);
  }
  const created = (await createRes.json()) as Resume;

  const putRes = await fetch(apiUrl(`/api/resumes/${encodeURIComponent(created.id)}`), {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: cleanTitle, mapping }),
  });
  if (putRes.ok) {
    return (await putRes.json()) as Resume;
  }
  return created;
}
