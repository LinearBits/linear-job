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
    ...(parsed.glossary?.length ? { glossary: parsed.glossary } : {}),
  };
}

export function fromJobsResumeMapping(mapping: ResumeMapping): ParsedResume {
  const contact = mapping.contact ?? {
    name: '',
    email: '',
    phone: '',
    location: '',
    links: [],
  };
  return {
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
    ...(mapping.glossary?.length ? { glossary: mapping.glossary } : {}),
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
  readonly mapping: ResumeMapping;
}> {
  const res = await getResumeRecord(id, signal);
  if (!res.ok || !res.data) {
    throw new Error(
      (!res.ok ? res.error : '') || 'Could not load the selected Linear Jobs résumé.',
    );
  }
  const { id: savedId, title, originalFilename, mapping } = res.data;
  return {
    id: savedId,
    title: title || originalFilename || mapping.contact?.name || 'Linear Jobs Résumé',
    mapping,
  };
}

export async function saveParsedResumeToJobsLibrary(input: {
  readonly title: string;
  readonly parsed: ParsedResume;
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
      if (updateRes.status >= 500 && updateRes.status !== 501 && updateRes.status !== 503) {
        throw new Error(`Failed to update résumé (${updateRes.status}). Please try again.`);
      }
      const payload = (await updateRes.json().catch(() => null)) as {
        detail?: unknown;
        error?: unknown;
        title?: unknown;
      } | null;
      const msg = [payload?.detail, payload?.error, payload?.title].find(
        (v): v is string => typeof v === 'string' && v.trim() !== '',
      );
      throw new Error(msg?.trim() || `Failed to update résumé (${updateRes.status})`);
    }
    return (await updateRes.json()) as Resume;
  }

  // A new library entry saves the structured mapping directly via /drafts
  // instead of uploading synthesized text to /api/resumes and wasting LLM tokens.
  const createRes = await fetch(apiUrl('/api/resumes/drafts'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: cleanTitle, mapping, isPublic: false }),
  });
  if (!createRes.ok) {
    if (createRes.status >= 500 && createRes.status !== 501 && createRes.status !== 503) {
      throw new Error(`Failed to create résumé (${createRes.status}). Please try again.`);
    }
    const payload = (await createRes.json().catch(() => null)) as {
      detail?: unknown;
      error?: unknown;
      title?: unknown;
    } | null;
    const msg = [payload?.detail, payload?.error, payload?.title].find(
      (v): v is string => typeof v === 'string' && v.trim() !== '',
    );
    throw new Error(msg?.trim() || `Failed to create résumé (${createRes.status})`);
  }
  return (await createRes.json()) as Resume;
}
