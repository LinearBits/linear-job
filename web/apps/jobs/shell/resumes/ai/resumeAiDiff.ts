import type { ResumeMapping } from '../data/resumesApi';
import type { ResumeDiffChange } from '../data/resumesApi';

const MARKDOWN_LINK_REGEX = /\[[^\]]+\]\([^\)]+\)/g;
const PLACEHOLDER_REGEX = /\[[^\]]+\]/g;
/** How papers number or mark a reference: "[1]", "[2-3]", "[4, 7]", "[J1]", "[Online]". */
const CITATION_REGEX = /\[(?:[A-Z]{0,2}\d{1,3}(?:\s*[-–,]\s*[A-Z]{0,2}\d{1,3})*|online)\]/gi;

/**
 * Extracts all bracketed placeholder strings (e.g. "[cut X% latency]") found in
 * résumé: its headline, summary, dates, bullets, skills, education, certificates and papers.
 * Markdown links such as "[Portfolio](https://...)" are stripped first to avoid false alarms.
 */
export function listResumePlaceholders(mapping: ResumeMapping): string[] {
  const matches: string[] = [];
  const scan = (text?: string) => {
    if (!text) return;
    const cleaned = text.replace(MARKDOWN_LINK_REGEX, '');
    const found = cleaned.match(PLACEHOLDER_REGEX);
    if (found) {
      matches.push(...found);
    }
  };

  scan(mapping.contact?.headline);
  scan(mapping.summary);
  for (const exp of mapping.experience ?? []) {
    scan(exp.role);
    scan(exp.company);
    scan(exp.start);
    scan(exp.end);
    for (const b of exp.bullets ?? []) {
      scan(typeof b === 'string' ? b : b.text);
    }
  }
  for (const proj of mapping.projects ?? []) {
    scan(proj.name);
    for (const b of proj.bullets ?? []) {
      scan(typeof b === 'string' ? b : b.text);
    }
  }
  for (const skill of mapping.skills ?? []) {
    scan(typeof skill === 'string' ? skill : skill.name);
  }
  for (const edu of mapping.education ?? []) {
    scan(edu.school);
    scan(edu.degree);
    scan(edu.end);
    scan(edu.details);
  }
  for (const cert of mapping.certifications ?? []) {
    const name = typeof cert === 'string' ? cert : cert.name;
    scan(name);
    if (typeof cert !== 'string') {
      scan(cert.issuer);
      scan(cert.date);
    }
  }
  // Only here: in a bullet, "[240]" is a number the person still has to replace.
  for (const publication of mapping.publications ?? []) {
    scan(publication.replace(CITATION_REGEX, ''));
  }

  return matches;
}

/** `experience[2].bullets[4]` → [2, 4]; a whole-entry path has -1 for its bullet. */
function pathIndexes(path: string): [number, number] {
  const match = /\[(\d+)\](?:\.bullets\[(\d+)\])?/.exec(path);
  return [Number(match?.[1] ?? -1), Number(match?.[2] ?? -1)];
}

/**
 * Removals splice their list, so every later index shifts down one. Edits go
 * first, then removals from the highest index down, so each change still
 * lands on the entry it names.
 */
function inApplyOrder(changes: ResumeDiffChange[]): ResumeDiffChange[] {
  const removals = changes
    .filter((change) => change.after === '')
    .sort((a, b) => {
      const [aEntry, aBullet] = pathIndexes(a.path);
      const [bEntry, bBullet] = pathIndexes(b.path);
      return bEntry - aEntry || bBullet - aBullet;
    });
  return [...changes.filter((change) => change.after !== ''), ...removals];
}

/**
 * Selectively merges accepted changes from `updated` into `original`.
 * If all changes are accepted, returns `updated`.
 * If no changes are accepted, returns `original`.
 */
export function applyAcceptedChanges(
  original: ResumeMapping,
  updated: ResumeMapping,
  acceptedIds: Set<string>,
  changes: ResumeDiffChange[],
  { pathwise = false }: { pathwise?: boolean } = {},
): ResumeMapping {
  if (changes.length === 0 || acceptedIds.size === 0) {
    return original;
  }
  if (!pathwise && acceptedIds.size === changes.length) {
    return updated;
  }

  // Deep copy original
  const result: ResumeMapping = JSON.parse(JSON.stringify(original));

  for (const change of inApplyOrder(changes.filter((change) => acceptedIds.has(change.id)))) {
    const path = change.path;

    if (path === 'summary') {
      result.summary = updated.summary;
    } else if (path === 'skills') {
      result.skills = JSON.parse(JSON.stringify(updated.skills));
    } else if (path.startsWith('experience[')) {
      const expMatch = path.match(/^experience\[(\d+)\](\.bullets\[(\d+)\]|\.role|\.company)?/);
      if (expMatch) {
        const expIdx = parseInt(expMatch[1]!, 10);
        if (!result.experience) result.experience = [];
        const sub = expMatch[2];
        if (!sub) {
          if (change.after === '') {
            // Deleted role
            if (result.experience[expIdx]) {
              result.experience.splice(expIdx, 1);
            }
          } else if (updated.experience && updated.experience[expIdx]) {
            if (expIdx < result.experience.length) {
              result.experience[expIdx] = JSON.parse(JSON.stringify(updated.experience[expIdx]));
            } else {
              result.experience.push(JSON.parse(JSON.stringify(updated.experience[expIdx])));
            }
          }
        } else if (result.experience[expIdx]) {
          const resExp = result.experience[expIdx];
          if (sub.startsWith('.bullets[')) {
            const bulletMatch = sub.match(/^\.bullets\[(\d+)\]/);
            if (bulletMatch) {
              const bIdx = parseInt(bulletMatch[1]!, 10);
              if (change.after === '') {
                // Deleted bullet
                if (resExp.bullets && bIdx < resExp.bullets.length) {
                  resExp.bullets.splice(bIdx, 1);
                }
              } else if (updated.experience && updated.experience[expIdx]?.bullets) {
                const updBullet = updated.experience[expIdx].bullets[bIdx];
                if (updBullet !== undefined) {
                  if (!resExp.bullets) resExp.bullets = [];
                  while (resExp.bullets.length <= bIdx) {
                    resExp.bullets.push({ text: '', tags: [] });
                  }
                  resExp.bullets[bIdx] = JSON.parse(JSON.stringify(updBullet));
                }
              }
            }
          } else if (sub === '.role' && updated.experience && updated.experience[expIdx]) {
            resExp.role = updated.experience[expIdx].role;
          } else if (sub === '.company' && updated.experience && updated.experience[expIdx]) {
            resExp.company = updated.experience[expIdx].company;
          }
        }
      }
    } else if (path.startsWith('projects[')) {
      const projMatch = path.match(/^projects\[(\d+)\](\.bullets\[(\d+)\]|\.name)?/);
      if (projMatch) {
        const pIdx = parseInt(projMatch[1]!, 10);
        if (!result.projects) result.projects = [];
        const sub = projMatch[2];
        if (!sub) {
          if (change.after === '') {
            if (result.projects[pIdx]) {
              result.projects.splice(pIdx, 1);
            }
          } else if (updated.projects && updated.projects[pIdx]) {
            if (pIdx < result.projects.length) {
              result.projects[pIdx] = JSON.parse(JSON.stringify(updated.projects[pIdx]));
            } else {
              result.projects.push(JSON.parse(JSON.stringify(updated.projects[pIdx])));
            }
          }
        } else if (result.projects[pIdx]) {
          const resProj = result.projects[pIdx];
          if (sub.startsWith('.bullets[')) {
            const bulletMatch = sub.match(/^\.bullets\[(\d+)\]/);
            if (bulletMatch) {
              const bIdx = parseInt(bulletMatch[1]!, 10);
              if (change.after === '') {
                if (resProj.bullets && bIdx < resProj.bullets.length) {
                  resProj.bullets.splice(bIdx, 1);
                }
              } else if (updated.projects && updated.projects[pIdx]?.bullets) {
                const updBullet = updated.projects[pIdx].bullets[bIdx];
                if (updBullet !== undefined) {
                  if (!resProj.bullets) resProj.bullets = [];
                  while (resProj.bullets.length <= bIdx) {
                    resProj.bullets.push({ text: '', tags: [] });
                  }
                  resProj.bullets[bIdx] = JSON.parse(JSON.stringify(updBullet));
                }
              }
            }
          } else if (sub === '.name' && updated.projects && updated.projects[pIdx]) {
            resProj.name = updated.projects[pIdx].name;
          }
        }
      }
    } else if (path.startsWith('education[')) {
      const eduMatch = path.match(/^education\[(\d+)\]/);
      if (eduMatch) {
        const eduIdx = parseInt(eduMatch[1]!, 10);
        if (!result.education) result.education = [];
        if (change.after === '') {
          if (result.education[eduIdx]) {
            result.education.splice(eduIdx, 1);
          }
        } else if (updated.education && updated.education[eduIdx]) {
          if (eduIdx < result.education.length) {
            result.education[eduIdx] = JSON.parse(JSON.stringify(updated.education[eduIdx]));
          } else {
            result.education.push(JSON.parse(JSON.stringify(updated.education[eduIdx])));
          }
        }
      }
    } else if (path.startsWith('certifications[')) {
      const certMatch = path.match(/^certifications\[(\d+)\]/);
      if (certMatch) {
        const certIdx = parseInt(certMatch[1]!, 10);
        if (!result.certifications) result.certifications = [];
        if (change.after === '') {
          if (result.certifications[certIdx]) {
            result.certifications.splice(certIdx, 1);
          }
        } else if (updated.certifications && updated.certifications[certIdx]) {
          if (certIdx < result.certifications.length) {
            result.certifications[certIdx] = JSON.parse(
              JSON.stringify(updated.certifications[certIdx]),
            );
          } else {
            result.certifications.push(JSON.parse(JSON.stringify(updated.certifications[certIdx])));
          }
        }
      }
    }
  }

  return result;
}

type Listed = { bullets?: unknown[] | undefined };

function sameShape(a: Listed[] | undefined, b: Listed[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return (
    left.length === right.length &&
    left.every((item, i) => (item.bullets?.length ?? 0) === (right[i]?.bullets?.length ?? 0))
  );
}

/**
 * The accepted changes applied to `base`, the editor's résumé when Apply is
 * pressed: it may hold edits made while the AI worked on `original` (the
 * saved copy). Change paths are list indexes, so they carry over only while
 * the lists still line up; null when they don't, and the caller asks before
 * replacing those edits.
 */
export function rebaseAcceptedChanges(
  base: ResumeMapping,
  original: ResumeMapping,
  updated: ResumeMapping,
  acceptedIds: Set<string>,
  changes: ResumeDiffChange[],
): ResumeMapping | null {
  if (base === original || JSON.stringify(base) === JSON.stringify(original)) {
    return applyAcceptedChanges(original, updated, acceptedIds, changes);
  }
  // Only the lists an accepted change points into have to line up: a bullet
  // added elsewhere cannot misplace a new summary.
  const touched = new Set(
    changes.filter((change) => acceptedIds.has(change.id)).map((c) => c.path.split('[')[0]),
  );
  if (
    (touched.has('experience') && !sameShape(base.experience, original.experience)) ||
    (touched.has('projects') && !sameShape(base.projects, original.projects)) ||
    (touched.has('education') &&
      (base.education ?? []).length !== (original.education ?? []).length) ||
    (touched.has('certifications') &&
      (base.certifications ?? []).length !== (original.certifications ?? []).length)
  ) {
    return null;
  }
  return applyAcceptedChanges(base, updated, acceptedIds, changes, { pathwise: true });
}
