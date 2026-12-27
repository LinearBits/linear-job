import { describe, expect, it } from 'vitest';
import { listResumePlaceholders } from '../ai/resumeAiDiff';
import { RESUME_TEMPLATES } from '../ResumeTemplate';
import { MORE_ROLE_BLUEPRINTS } from './moreRoleBlueprints';
import { ROLE_BLUEPRINTS, resumeCover } from './roleBlueprints';
import { STARTER_ICONS } from './StarterArt';

const released = new Set<string>(
  RESUME_TEMPLATES.filter((template) => template.public).map((template) => template.id),
);

describe('role starters', () => {
  it('each open on a released design, with a name of their own', () => {
    expect(new Set(ROLE_BLUEPRINTS.map((role) => role.id)).size).toBe(ROLE_BLUEPRINTS.length);
    expect(new Set(ROLE_BLUEPRINTS.map((role) => role.label)).size).toBe(ROLE_BLUEPRINTS.length);
    for (const role of MORE_ROLE_BLUEPRINTS) {
      expect(released, role.id).toContain(role.mapping.templateId);
    }
    for (const role of ROLE_BLUEPRINTS) expect(STARTER_ICONS[role.id]).toBeTruthy();
  });

  it('put every number in a bullet in brackets, so nobody sends an example as a fact', () => {
    for (const role of MORE_ROLE_BLUEPRINTS) {
      const bullets = [...role.mapping.experience, ...role.mapping.projects].flatMap((entry) =>
        entry.bullets.map((bullet) => bullet.text),
      );
      expect(bullets.length, role.id).toBeGreaterThanOrEqual(4);
      for (const text of bullets) {
        expect(text).toMatch(/\[[^\]]+\]/);
        expect(text.replace(/\[[^\]]*\]/g, ''), role.id).not.toMatch(/\d/);
        expect(text).not.toContain('—');
      }
    }
  });

  it('never carry a made-up employer, date or degree', () => {
    for (const role of ROLE_BLUEPRINTS) {
      const found = listResumePlaceholders(role.mapping);
      for (const part of ['[Company]', '[Month Year]', '[University]', '[Year]']) {
        expect(found, role.id).toContain(part);
      }
      for (const entry of role.mapping.education) expect(entry.degree).toMatch(/^\[/);
    }
  });

  it('leave the covers of saved résumés as they were', () => {
    const drawings = new Set(ROLE_BLUEPRINTS.flatMap((role) => (role.art ? [role.art] : [])));
    expect(drawings.size).toBe(4);
    for (const template of ['federal', 'ivy', undefined]) {
      expect(drawings).toContain(resumeCover('resume-1', template));
    }
  });
});
