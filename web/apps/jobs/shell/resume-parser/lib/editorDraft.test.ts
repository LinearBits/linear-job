import { describe, expect, it } from 'vitest';
import { parseResume } from '../engine';
import {
  blankEducation,
  blankExperience,
  blankProject,
  createDraft,
  createResume,
  isDraftChanged,
} from './editorDraft';
import { SAMPLE_RESUME } from './resumeUtils';

const resume = parseResume(SAMPLE_RESUME, 'unified-v1').resume;

describe('editor draft entry keys', () => {
  it('gives every entry its own key', () => {
    const draft = createDraft(resume);
    const uids = [
      ...draft.experience,
      ...draft.education,
      ...draft.projects,
      blankExperience(),
      blankEducation(),
      blankProject(),
    ].map((entry) => entry.uid);
    expect(new Set(uids).size).toBe(uids.length);
  });

  it('keeps the keys out of the saved résumé', () => {
    const draft = createDraft(resume);
    const saved = createResume({
      ...draft,
      experience: [...draft.experience, blankExperience()],
      education: [...draft.education, blankEducation()],
      projects: [...draft.projects, blankProject()],
    });
    for (const entry of [...saved.experience, ...saved.education, ...saved.projects]) {
      expect(entry).not.toHaveProperty('uid');
    }
    expect(saved.experience.at(-1)).toEqual({
      role: '',
      company: '',
      location: '',
      startDate: '',
      endDate: '',
      current: false,
      highlights: [],
    });
  });
});

describe('editor draft changes', () => {
  it('counts only edits that would save something different', () => {
    const draft = createDraft(resume);
    expect(isDraftChanged(draft, resume)).toBe(false);
    expect(isDraftChanged({ ...draft, skills: `${draft.skills}\n\n` }, resume)).toBe(false);
    expect(isDraftChanged({ ...draft, name: 'Maya Chen' }, resume)).toBe(true);
    expect(
      isDraftChanged({ ...draft, education: [...draft.education, blankEducation()] }, resume),
    ).toBe(true);
    expect(resume.experience.length).toBeGreaterThan(0);
    expect(isDraftChanged({ ...draft, experience: [] }, resume)).toBe(true);
  });
});
