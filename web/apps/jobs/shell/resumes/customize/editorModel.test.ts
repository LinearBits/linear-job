import { describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import {
  addResumeBullet,
  alignResumeTarget,
  appendResumeSectionContent,
  canMoveResumeTarget,
  canRemoveResumeTarget,
  canReorderResumeTargets,
  duplicateResumeTarget,
  isResumeSectionHidden,
  isResumeTargetDirectlyLocked,
  isResumeTargetLocked,
  moveResumeTarget,
  moveResumeTargetToBoundary,
  reorderResumeTargets,
  removeResumeTarget,
  resetResumeSectionTitle,
  resetResumeVisualDesign,
  resolveSectionOrder,
  setResumeSectionHidden,
  setResumeSectionTitle,
  setResumeTargetLocked,
  updateResumeField,
} from './editorModel';

function mapping(): ResumeMapping {
  return {
    contact: {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '',
      location: 'London',
      links: [],
    },
    summary: 'Engineer',
    skills: [
      { name: 'TypeScript', category: 'Web', tags: [], weight: 2 },
      { name: 'Go', category: 'Backend', tags: [], weight: 1 },
    ],
    experience: [
      {
        company: 'First',
        role: 'Engineer',
        start: '2020',
        end: '2022',
        bullets: [
          { text: 'Built APIs', tags: [] },
          { text: 'Led migrations', tags: [] },
        ],
      },
      {
        company: 'Second',
        role: 'Lead',
        start: '2022',
        end: '',
        bullets: [],
      },
    ],
    projects: [],
    education: [],
    certifications: [],
  };
}

describe('resume canvas editor model', () => {
  it('updates nested fields without mutating the source mapping', () => {
    const source = mapping();
    const result = updateResumeField(
      source,
      ['experience', 0, 'bullets', 1, 'text'],
      'Led platform migrations',
    );

    expect(result.experience[0]?.bullets[1]?.text).toBe('Led platform migrations');
    expect(source.experience[0]?.bullets[1]?.text).toBe('Led migrations');
    expect(result.experience).not.toBe(source.experience);
  });

  it('rejects unsafe, stale, locked, and no-op field writes without creating history states', () => {
    const source = mapping();
    expect(updateResumeField(source, ['summary'], source.summary)).toBe(source);
    expect(updateResumeField(source, ['skills', 99, 'name'], 'Ghost skill')).toBe(source);
    expect(updateResumeField(source, ['__proto__', 'polluted'], 'yes')).toBe(source);
    expect(({} as { polluted?: string }).polluted).toBeUndefined();

    const sectionLocked = setResumeTargetLocked(
      source,
      { kind: 'section', section: 'experience' },
      true,
    );
    expect(updateResumeField(sectionLocked, ['experience', 0, 'role'], 'Director')).toBe(
      sectionLocked,
    );

    const bulletLocked = setResumeTargetLocked(
      source,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 0 },
      true,
    );
    expect(
      updateResumeField(
        bulletLocked,
        ['experience', 0, 'bullets', 0, 'text'],
        'Changed behind lock',
      ),
    ).toBe(bulletLocked);
  });

  it('writes the headline, tagline, and project role paths the canvas edits', () => {
    const source = mapping();
    source.projects = [{ name: 'Compiler Lab', tags: [], bullets: [] }];

    const withHeadline = updateResumeField(source, ['contact', 'headline'], 'Staff Engineer');
    const withTagline = updateResumeField(withHeadline, ['contact', 'tagline'], 'Go | AWS');
    const withRole = updateResumeField(withTagline, ['projects', 0, 'role'], 'Founder');

    expect(withRole.contact).toMatchObject({ headline: 'Staff Engineer', tagline: 'Go | AWS' });
    expect(withRole.projects[0]).toMatchObject({ name: 'Compiler Lab', role: 'Founder' });
    expect(source.contact.headline).toBeUndefined();
    expect(source.projects[0]!.role).toBeUndefined();
    expect(
      updateResumeField(
        setResumeTargetLocked(source, { kind: 'header' }, true),
        ['contact', 'headline'],
        'Blocked',
      ).contact.headline,
    ).toBeUndefined();
  });

  it('appends into an existing empty array from the placeholder index', () => {
    const source = mapping();
    const result = updateResumeField(source, ['contact', 'links', 0], 'https://ada.dev');

    expect(result).not.toBe(source);
    expect(result.contact.links).toEqual(['https://ada.dev']);
    expect(source.contact.links).toEqual([]);
    expect(updateResumeField(source, ['contact', 'links', 1], 'https://ada.dev')).toBe(source);
  });

  it('creates arrays for missing and null numeric-path containers', () => {
    const missingLinks = mapping();
    delete (missingLinks.contact as Partial<typeof missingLinks.contact>).links;
    const withMissingLink = updateResumeField(
      missingLinks,
      ['contact', 'links', 0],
      'https://ada.dev',
    );

    const nullLinks = mapping();
    (nullLinks.contact as unknown as { links: null }).links = null;
    const withNullLink = updateResumeField(
      nullLinks,
      ['contact', 'links', 0],
      'https://github.com/ada',
    );

    const missingBullets = mapping();
    (
      missingBullets.experience[1] as unknown as {
        bullets?: null;
      }
    ).bullets = null;
    const withNestedBullet = updateResumeField(
      missingBullets,
      ['experience', 1, 'bullets', 0, 'text'],
      'Built a compiler',
    );

    expect(Array.isArray(withMissingLink.contact.links)).toBe(true);
    expect(withMissingLink.contact.links).toEqual(['https://ada.dev']);
    expect(Array.isArray(withNullLink.contact.links)).toBe(true);
    expect(withNullLink.contact.links).toEqual(['https://github.com/ada']);
    expect(Array.isArray(withNestedBullet.experience[1]?.bullets)).toBe(true);
    expect(withNestedBullet.experience[1]?.bullets[0]?.text).toBe('Built a compiler');
  });

  it('moves sections, entries, and nested bullets with boundary guards', () => {
    const source = mapping();
    const sectionTarget = { kind: 'section', section: 'experience' } as const;
    const movedSection = moveResumeTarget(source, sectionTarget, -1);
    const order = movedSection.presentation?.sectionOrder ?? [];
    expect(order.indexOf('experience')).toBeLessThan(order.indexOf('skills'));

    const movedEntry = moveResumeTarget(
      source,
      { kind: 'item', section: 'experience', index: 1 },
      -1,
    );
    expect(movedEntry.experience.map((entry) => entry.company)).toEqual(['Second', 'First']);

    const movedBullet = moveResumeTarget(
      source,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 1 },
      -1,
    );
    expect(movedBullet.experience[0]?.bullets.map((bullet) => bullet.text)).toEqual([
      'Led migrations',
      'Built APIs',
    ]);
    expect(
      canMoveResumeTarget(
        source,
        { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 0 },
        -1,
      ),
    ).toBe(false);
  });

  it('moves sections across empty sections in one visible step', () => {
    const source = mapping();
    source.education = [
      { school: 'University', degree: 'B.S.', start: '2015', end: '2019', details: '' },
    ];
    const moved = moveResumeTarget(source, { kind: 'section', section: 'experience' }, 1);
    const visibleOrder = (moved.presentation?.sectionOrder ?? []).filter((section) => {
      if (section === 'summary') return Boolean(moved.summary);
      return (moved[section]?.length ?? 0) > 0;
    });

    expect(visibleOrder).toEqual(['summary', 'skills', 'education', 'experience']);
    expect(canMoveResumeTarget(source, { kind: 'section', section: 'experience' }, 1)).toBe(true);
  });

  it('removes only the selected block and can align its containing section', () => {
    const source = mapping();
    const withoutSkill = removeResumeTarget(source, {
      kind: 'item',
      section: 'skills',
      index: 0,
    });
    expect(withoutSkill.skills.map((skill) => skill.name)).toEqual(['Go']);

    const withoutBullet = removeResumeTarget(source, {
      kind: 'bullet',
      section: 'experience',
      index: 0,
      bulletIndex: 0,
    });
    expect(withoutBullet.experience[0]?.bullets).toHaveLength(1);

    const aligned = alignResumeTarget(
      source,
      { kind: 'item', section: 'experience', index: 0 },
      'center',
    );
    expect(aligned.presentation?.sectionAlignments?.experience).toBe('center');
    expect(
      alignResumeTarget(aligned, { kind: 'item', section: 'experience', index: 0 }, 'center'),
    ).toBe(aligned);
  });

  it('preserves legacy certification representations during moves and removals', () => {
    const source = mapping();
    source.certifications = [
      'Legacy credential',
      { name: 'Structured credential', issuer: 'Issuer' },
    ];

    const moved = moveResumeTarget(
      source,
      { kind: 'item', section: 'certifications', index: 1 },
      -1,
    );
    const removed = removeResumeTarget(source, {
      kind: 'item',
      section: 'certifications',
      index: 1,
    });

    expect(moved.certifications).toEqual([
      { name: 'Structured credential', issuer: 'Issuer' },
      'Legacy credential',
    ]);
    expect(typeof moved.certifications[1]).toBe('string');
    expect(removed.certifications).toEqual(['Legacy credential']);
  });

  it('preserves a legacy certification name when adding structured fields', () => {
    const source = mapping();
    source.certifications = ['Legacy credential'];

    const result = updateResumeField(source, ['certifications', 0, 'issuer'], 'Credential issuer');

    expect(result.certifications[0]).toEqual({
      name: 'Legacy credential',
      issuer: 'Credential issuer',
    });
    expect(source.certifications).toEqual(['Legacy credential']);
    expect(updateResumeField(source, ['summary', 'nested'], 'invalid')).toBe(source);
  });

  it('normalizes duplicate and partial section orders for future-safe rendering', () => {
    expect(resolveSectionOrder(['experience', 'summary', 'experience'])).toEqual([
      'experience',
      'summary',
      'skills',
      'projects',
      'education',
      'certifications',
      'awards',
      'publications',
      'languages',
    ]);
  });

  it('does not enable moves for stale or empty-section selections', () => {
    const source = mapping();
    source.summary = '';
    expect(canMoveResumeTarget(source, { kind: 'section', section: 'summary' }, 1)).toBe(false);
    expect(canMoveResumeTarget(source, { kind: 'item', section: 'skills', index: -1 }, 1)).toBe(
      false,
    );
    expect(
      canMoveResumeTarget(
        source,
        { kind: 'bullet', section: 'experience', index: 0, bulletIndex: -1 },
        1,
      ),
    ).toBe(false);
  });

  it('appends contextual starter content for every supported section', () => {
    const source = mapping();
    const summary = appendResumeSectionContent(source, 'summary');
    const skills = appendResumeSectionContent(source, 'skills');
    const experience = appendResumeSectionContent(source, 'experience');
    const projects = appendResumeSectionContent(source, 'projects');
    const education = appendResumeSectionContent(source, 'education');
    const certifications = appendResumeSectionContent(source, 'certifications');
    const awards = appendResumeSectionContent(source, 'awards');
    const publications = appendResumeSectionContent(source, 'publications');
    const languages = appendResumeSectionContent(source, 'languages');

    expect(summary.summary).toContain('impact-focused');
    expect(skills.skills[2]?.name).toBe('New skill');
    expect(experience.experience[2]).toMatchObject({ company: 'Company', role: 'Role' });
    expect(projects.projects[0]?.name).toBe('New project');
    expect(education.education[0]).toMatchObject({ school: 'School', degree: 'Degree' });
    expect(certifications.certifications[0]).toMatchObject({
      name: 'New certification',
    });
    expect(awards.awards).toEqual(['New award']);
    expect(publications.publications).toEqual(['New publication']);
    expect(languages.languages).toEqual(['New language']);
    expect(source).toEqual(mapping());
  });

  it('adds bullets to experience and projects with bounds and lock guards', () => {
    const source = mapping();
    source.projects = [{ name: 'Compiler', tags: [], bullets: [] }];
    const experience = addResumeBullet(source, 'experience', 1, 'Grew the team');
    const project = addResumeBullet(source, 'projects', 0);

    expect(experience.experience[1]?.bullets[0]).toEqual({
      text: 'Grew the team',
      tags: [],
    });
    expect(project.projects[0]?.bullets[0]?.text).toBe('New achievement');
    expect(addResumeBullet(source, 'experience', -1)).toBe(source);
    expect(addResumeBullet(source, 'experience', 99)).toBe(source);

    const locked = setResumeTargetLocked(source, { kind: 'section', section: 'experience' }, true);
    expect(addResumeBullet(locked, 'experience', 0)).toBe(locked);
  });

  it('duplicates items and bullets deeply without accepting stale targets', () => {
    const source = mapping();
    const skill = duplicateResumeTarget(source, {
      kind: 'item',
      section: 'skills',
      index: 0,
    });
    const experience = duplicateResumeTarget(source, {
      kind: 'item',
      section: 'experience',
      index: 0,
    });
    const bullet = duplicateResumeTarget(source, {
      kind: 'bullet',
      section: 'experience',
      index: 0,
      bulletIndex: 0,
    });

    expect(skill.skills.map((item) => item.name)).toEqual(['TypeScript', 'TypeScript', 'Go']);
    expect(skill.skills[1]).not.toBe(skill.skills[0]);
    expect(experience.experience[1]).toEqual(experience.experience[0]);
    expect(experience.experience[1]).not.toBe(experience.experience[0]);
    expect(experience.experience[1]?.bullets[0]).not.toBe(experience.experience[0]?.bullets[0]);
    expect(bullet.experience[0]?.bullets.map((item) => item.text)).toEqual([
      'Built APIs',
      'Built APIs',
      'Led migrations',
    ]);
    expect(
      duplicateResumeTarget(source, {
        kind: 'bullet',
        section: 'experience',
        index: 0,
        bulletIndex: 99,
      }),
    ).toBe(source);
    expect(duplicateResumeTarget(source, { kind: 'item', section: 'education', index: 0 })).toBe(
      source,
    );
  });

  it('moves sections, items, and bullets directly to either boundary', () => {
    const source = mapping();
    source.education = [
      { school: 'University', degree: 'B.S.', start: '2015', end: '2019', details: '' },
    ];
    const section = moveResumeTargetToBoundary(
      source,
      { kind: 'section', section: 'experience' },
      'top',
    );
    const item = moveResumeTargetToBoundary(
      source,
      { kind: 'item', section: 'skills', index: 0 },
      'bottom',
    );
    const bullet = moveResumeTargetToBoundary(
      source,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 0 },
      'bottom',
    );

    const visibleOrder = (section.presentation?.sectionOrder ?? []).filter((id) => {
      if (id === 'summary') return Boolean(section.summary);
      return (section[id]?.length ?? 0) > 0;
    });
    expect(visibleOrder).toEqual(['experience', 'summary', 'skills', 'education']);
    expect(item.skills.map((entry) => entry.name)).toEqual(['Go', 'TypeScript']);
    expect(bullet.experience[0]?.bullets.map((entry) => entry.text)).toEqual([
      'Led migrations',
      'Built APIs',
    ]);
    expect(
      moveResumeTargetToBoundary(source, { kind: 'item', section: 'skills', index: 0 }, 'top'),
    ).toBe(source);
    expect(
      moveResumeTargetToBoundary(
        source,
        { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 99 },
        'top',
      ),
    ).toBe(source);
  });

  it('reorders compatible drag sources and targets, including cross-item bullets', () => {
    const source = mapping();
    source.experience[1]!.bullets = [
      { text: 'Coached engineers', tags: [] },
      { text: 'Shipped roadmap', tags: [] },
    ];
    const reorderedItems = reorderResumeTargets(
      source,
      { kind: 'item', section: 'experience', index: 0 },
      { kind: 'item', section: 'experience', index: 1 },
      'after',
    );
    const reorderedSections = reorderResumeTargets(
      source,
      { kind: 'section', section: 'experience' },
      { kind: 'section', section: 'summary' },
      'before',
    );
    const reorderedBullets = reorderResumeTargets(
      source,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 1 },
      { kind: 'bullet', section: 'experience', index: 1, bulletIndex: 0 },
      'after',
    );

    expect(reorderedItems.experience.map((entry) => entry.company)).toEqual(['Second', 'First']);
    expect(reorderedSections.presentation?.sectionOrder?.slice(0, 2)).toEqual([
      'experience',
      'summary',
    ]);
    expect(reorderedBullets.experience[0]?.bullets.map((entry) => entry.text)).toEqual([
      'Built APIs',
    ]);
    expect(reorderedBullets.experience[1]?.bullets.map((entry) => entry.text)).toEqual([
      'Coached engineers',
      'Led migrations',
      'Shipped roadmap',
    ]);
    expect(
      canReorderResumeTargets(
        source,
        { kind: 'item', section: 'experience', index: 0 },
        { kind: 'item', section: 'skills', index: 0 },
      ),
    ).toBe(false);
    expect(
      reorderResumeTargets(
        source,
        { kind: 'item', section: 'experience', index: 0 },
        { kind: 'item', section: 'skills', index: 0 },
      ),
    ).toBe(source);

    const hidden = setResumeSectionHidden(source, 'summary', true);
    expect(
      canReorderResumeTargets(
        hidden,
        { kind: 'section', section: 'summary' },
        { kind: 'section', section: 'experience' },
      ),
    ).toBe(false);
  });

  it('hides and restores sections idempotently and excludes hidden sections from moves', () => {
    const source = mapping();
    const hidden = setResumeSectionHidden(source, 'skills', true);

    expect(isResumeSectionHidden(hidden, 'skills')).toBe(true);
    expect(setResumeSectionHidden(hidden, 'skills', true)).toBe(hidden);
    expect(canMoveResumeTarget(hidden, { kind: 'section', section: 'summary' }, 1)).toBe(true);
    const moved = moveResumeTarget(hidden, { kind: 'section', section: 'summary' }, 1);
    const visibleOrder = (moved.presentation?.sectionOrder ?? []).filter(
      (section) =>
        !isResumeSectionHidden(moved, section) &&
        (section === 'summary' ? Boolean(moved.summary) : (moved[section]?.length ?? 0) > 0),
    );
    expect(visibleOrder).toEqual(['experience', 'summary']);

    const shown = setResumeSectionHidden(hidden, 'skills', false);
    expect(isResumeSectionHidden(shown, 'skills')).toBe(false);
    expect(shown.presentation?.hiddenSections).toBeUndefined();
  });

  it('tracks direct and inherited locks and protects locked commands', () => {
    const source = mapping();
    const sectionLocked = setResumeTargetLocked(
      source,
      { kind: 'section', section: 'experience' },
      true,
    );
    const itemTarget = { kind: 'item', section: 'experience', index: 0 } as const;
    const bulletTarget = {
      kind: 'bullet',
      section: 'experience',
      index: 0,
      bulletIndex: 0,
    } as const;

    expect(
      isResumeTargetDirectlyLocked(sectionLocked, {
        kind: 'section',
        section: 'experience',
      }),
    ).toBe(true);
    expect(isResumeTargetDirectlyLocked(sectionLocked, itemTarget)).toBe(false);
    expect(isResumeTargetLocked(sectionLocked, itemTarget)).toBe(true);
    expect(isResumeTargetLocked(sectionLocked, bulletTarget)).toBe(true);
    expect(moveResumeTarget(sectionLocked, itemTarget, 1)).toBe(sectionLocked);
    expect(removeResumeTarget(sectionLocked, bulletTarget)).toBe(sectionLocked);
    expect(alignResumeTarget(sectionLocked, itemTarget, 'center')).toBe(sectionLocked);
    expect(duplicateResumeTarget(sectionLocked, itemTarget)).toBe(sectionLocked);

    const directlyLocked = setResumeTargetLocked(sectionLocked, itemTarget, true);
    const parentUnlocked = setResumeTargetLocked(
      directlyLocked,
      { kind: 'section', section: 'experience' },
      false,
    );
    expect(isResumeTargetLocked(parentUnlocked, itemTarget)).toBe(true);
    const unlocked = setResumeTargetLocked(parentUnlocked, itemTarget, false);
    expect(isResumeTargetLocked(unlocked, itemTarget)).toBe(false);
    expect(unlocked.presentation?.lockedTargets).toBeUndefined();
    expect(setResumeSectionHidden(sectionLocked, 'experience', true)).toBe(sectionLocked);
  });

  it('blocks destructive parent deletion while a present descendant is locked', () => {
    const source = mapping();
    const bulletLocked = setResumeTargetLocked(
      source,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 0 },
      true,
    );

    expect(
      removeResumeTarget(bulletLocked, {
        kind: 'item',
        section: 'experience',
        index: 0,
      }),
    ).toBe(bulletLocked);
    expect(
      canRemoveResumeTarget(bulletLocked, {
        kind: 'item',
        section: 'experience',
        index: 0,
      }),
    ).toBe(false);
    expect(
      removeResumeTarget(bulletLocked, {
        kind: 'section',
        section: 'experience',
      }),
    ).toBe(bulletLocked);

    const staleLock = mapping();
    staleLock.presentation = { lockedTargets: ['bullet:experience:99:0'] };
    expect(
      removeResumeTarget(staleLock, {
        kind: 'item',
        section: 'experience',
        index: 0,
      }),
    ).not.toBe(staleLock);
    expect(
      canRemoveResumeTarget(staleLock, {
        kind: 'item',
        section: 'experience',
        index: 0,
      }),
    ).toBe(true);
    const emptySummary = { ...mapping(), summary: '' };
    expect(canRemoveResumeTarget(emptySummary, { kind: 'section', section: 'summary' })).toBe(
      false,
    );
  });

  it('keeps indexed locks attached through adjacent and boundary moves', () => {
    const adjacent = mapping();
    adjacent.presentation = {
      lockedTargets: ['header', 'section:education', 'item:skills:0', 'bullet:experience:0:0'],
    };

    const movedItem = moveResumeTarget(adjacent, { kind: 'item', section: 'skills', index: 1 }, -1);
    const movedBullet = moveResumeTarget(
      adjacent,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 1 },
      -1,
    );

    expect(movedItem.skills[1]?.name).toBe('TypeScript');
    expect(
      isResumeTargetDirectlyLocked(movedItem, {
        kind: 'item',
        section: 'skills',
        index: 1,
      }),
    ).toBe(true);
    expect(movedBullet.experience[0]?.bullets[1]?.text).toBe('Built APIs');
    expect(
      isResumeTargetDirectlyLocked(movedBullet, {
        kind: 'bullet',
        section: 'experience',
        index: 0,
        bulletIndex: 1,
      }),
    ).toBe(true);

    const boundary = mapping();
    boundary.skills.push({ name: 'Rust', category: 'Systems', tags: [], weight: 1 });
    boundary.experience[0]!.bullets.push({ text: 'Scaled systems', tags: [] });
    boundary.presentation = {
      lockedTargets: ['header', 'section:education', 'item:skills:0', 'bullet:experience:0:0'],
    };
    const itemAtTop = moveResumeTargetToBoundary(
      boundary,
      { kind: 'item', section: 'skills', index: 2 },
      'top',
    );
    const bulletAtTop = moveResumeTargetToBoundary(
      boundary,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 2 },
      'top',
    );

    expect(itemAtTop.skills[1]?.name).toBe('TypeScript');
    expect(itemAtTop.presentation?.lockedTargets).toEqual([
      'header',
      'section:education',
      'item:skills:1',
      'bullet:experience:0:0',
    ]);
    expect(bulletAtTop.experience[0]?.bullets[1]?.text).toBe('Built APIs');
    expect(bulletAtTop.presentation?.lockedTargets).toEqual([
      'header',
      'section:education',
      'item:skills:0',
      'bullet:experience:0:1',
    ]);
  });

  it('keeps locks on content through item, bullet, and cross-item reorders', () => {
    const items = mapping();
    items.skills.push({ name: 'Rust', category: 'Systems', tags: [], weight: 1 });
    items.presentation = {
      lockedTargets: ['header', 'section:education', 'item:skills:1'],
    };
    const reorderedItems = reorderResumeTargets(
      items,
      { kind: 'item', section: 'skills', index: 0 },
      { kind: 'item', section: 'skills', index: 2 },
      'after',
    );
    expect(reorderedItems.skills[0]?.name).toBe('Go');
    expect(reorderedItems.presentation?.lockedTargets).toEqual([
      'header',
      'section:education',
      'item:skills:0',
    ]);

    const bullets = mapping();
    bullets.experience[0]!.bullets.push({ text: 'Scaled systems', tags: [] });
    bullets.presentation = {
      lockedTargets: ['bullet:experience:0:1'],
    };
    const reorderedBullets = reorderResumeTargets(
      bullets,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 0 },
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 2 },
      'after',
    );
    expect(reorderedBullets.experience[0]?.bullets[0]?.text).toBe('Led migrations');
    expect(reorderedBullets.presentation?.lockedTargets).toEqual(['bullet:experience:0:0']);

    const crossItem = mapping();
    crossItem.experience[1]!.bullets = [
      { text: 'Coached engineers', tags: [] },
      { text: 'Shipped roadmap', tags: [] },
    ];
    crossItem.presentation = {
      lockedTargets: [
        'header',
        'section:education',
        'bullet:experience:0:1',
        'bullet:experience:1:1',
      ],
    };
    const reorderedAcrossItems = reorderResumeTargets(
      crossItem,
      { kind: 'bullet', section: 'experience', index: 0, bulletIndex: 0 },
      { kind: 'bullet', section: 'experience', index: 1, bulletIndex: 0 },
      'after',
    );

    expect(reorderedAcrossItems.experience[0]?.bullets[0]?.text).toBe('Led migrations');
    expect(reorderedAcrossItems.experience[1]?.bullets.map((bullet) => bullet.text)).toEqual([
      'Coached engineers',
      'Built APIs',
      'Shipped roadmap',
    ]);
    expect(reorderedAcrossItems.presentation?.lockedTargets).toEqual([
      'header',
      'section:education',
      'bullet:experience:0:0',
      'bullet:experience:1:2',
    ]);
  });

  it('shifts surviving locks after removals and drops locks for removed content', () => {
    const items = mapping();
    items.skills.push({ name: 'Rust', category: 'Systems', tags: [], weight: 1 });
    items.presentation = {
      lockedTargets: ['header', 'section:education', 'item:skills:1'],
    };
    const withoutFirstSkill = removeResumeTarget(items, {
      kind: 'item',
      section: 'skills',
      index: 0,
    });
    expect(withoutFirstSkill.skills[0]?.name).toBe('Go');
    expect(withoutFirstSkill.presentation?.lockedTargets).toEqual([
      'header',
      'section:education',
      'item:skills:0',
    ]);

    const bullets = mapping();
    bullets.presentation = {
      lockedTargets: ['bullet:experience:0:1'],
    };
    const withoutFirstBullet = removeResumeTarget(bullets, {
      kind: 'bullet',
      section: 'experience',
      index: 0,
      bulletIndex: 0,
    });
    expect(withoutFirstBullet.experience[0]?.bullets[0]?.text).toBe('Led migrations');
    expect(withoutFirstBullet.presentation?.lockedTargets).toEqual(['bullet:experience:0:0']);

    const nested = mapping();
    nested.experience[1]!.bullets = [{ text: 'Coached engineers', tags: [] }];
    nested.presentation = {
      lockedTargets: ['header', 'section:education', 'bullet:experience:1:0'],
    };
    const withoutFirstExperience = removeResumeTarget(nested, {
      kind: 'item',
      section: 'experience',
      index: 0,
    });
    expect(withoutFirstExperience.experience[0]?.company).toBe('Second');
    expect(withoutFirstExperience.presentation?.lockedTargets).toEqual([
      'header',
      'section:education',
      'bullet:experience:0:0',
    ]);

    const removableSection = mapping();
    removableSection.presentation = {
      lockedTargets: ['header', 'section:education'],
    };
    const withoutExperience = removeResumeTarget(removableSection, {
      kind: 'section',
      section: 'experience',
    });
    expect(withoutExperience.presentation?.lockedTargets).toEqual(['header', 'section:education']);
  });

  it('leaves duplicates unlocked while shifting locks for existing content', () => {
    const items = mapping();
    items.experience[1]!.bullets = [{ text: 'Coached engineers', tags: [] }];
    items.presentation = {
      lockedTargets: [
        'header',
        'section:education',
        'bullet:experience:0:0',
        'item:experience:1',
        'bullet:experience:1:0',
      ],
    };
    const duplicatedItem = duplicateResumeTarget(items, {
      kind: 'item',
      section: 'experience',
      index: 0,
    });

    expect(duplicatedItem.experience.map((entry) => entry.company)).toEqual([
      'First',
      'First',
      'Second',
    ]);
    expect(duplicatedItem.presentation?.lockedTargets).toEqual([
      'header',
      'section:education',
      'bullet:experience:0:0',
      'item:experience:2',
      'bullet:experience:2:0',
    ]);
    expect(
      isResumeTargetDirectlyLocked(duplicatedItem, {
        kind: 'bullet',
        section: 'experience',
        index: 1,
        bulletIndex: 0,
      }),
    ).toBe(false);

    const bullets = mapping();
    bullets.presentation = {
      lockedTargets: ['header', 'section:education', 'bullet:experience:0:1'],
    };
    const duplicatedBullet = duplicateResumeTarget(bullets, {
      kind: 'bullet',
      section: 'experience',
      index: 0,
      bulletIndex: 0,
    });
    expect(duplicatedBullet.experience[0]?.bullets.map((bullet) => bullet.text)).toEqual([
      'Built APIs',
      'Built APIs',
      'Led migrations',
    ]);
    expect(duplicatedBullet.presentation?.lockedTargets).toEqual([
      'header',
      'section:education',
      'bullet:experience:0:2',
    ]);
    expect(
      isResumeTargetDirectlyLocked(duplicatedBullet, {
        kind: 'bullet',
        section: 'experience',
        index: 0,
        bulletIndex: 1,
      }),
    ).toBe(false);
  });

  it('renames and resets section titles while respecting section locks', () => {
    const source = mapping();
    const renamed = setResumeSectionTitle(source, 'experience', 'Career highlights');

    expect(renamed.presentation?.sectionTitles?.experience).toBe('Career highlights');
    expect(setResumeSectionTitle(renamed, 'experience', ' Career highlights ')).toBe(renamed);
    expect(resetResumeSectionTitle(renamed, 'experience').presentation?.sectionTitles).toBe(
      undefined,
    );
    expect(setResumeSectionTitle(renamed, 'experience', '   ').presentation?.sectionTitles).toBe(
      undefined,
    );

    const locked = setResumeTargetLocked(source, { kind: 'section', section: 'experience' }, true);
    expect(setResumeSectionTitle(locked, 'experience', 'Work')).toBe(locked);
  });

  it('resets visual design while retaining content, order, visibility, titles, and locks', () => {
    const source = mapping();
    source.templateId = 'executive';
    source.presentation = {
      accentColor: '#aa0000',
      textColor: '#111111',
      headerAlignment: 'center',
      sectionOrder: ['experience', 'summary', 'skills'],
      sectionAlignments: { experience: 'right' },
      fontFamily: 'serif',
      fontScale: 1.15,
      lineHeight: 'relaxed',
      pageMargin: 'wide',
      sectionSpacing: 'airy',
      headingStyle: 'accent',
      hiddenSections: ['projects'],
      sectionTitles: { experience: 'Career' },
      lockedTargets: ['section:experience'],
      futurePluginState: { density: 'editorial', version: 2 },
    } as typeof source.presentation & {
      futurePluginState: { density: string; version: number };
    };

    const reset = resetResumeVisualDesign(source);
    expect(reset.templateId).toBeUndefined();
    expect(reset.summary).toBe(source.summary);
    expect(reset.experience).toBe(source.experience);
    expect(reset.presentation).toEqual({
      sectionOrder: ['experience', 'summary', 'skills'],
      hiddenSections: ['projects'],
      sectionTitles: { experience: 'Career' },
      lockedTargets: ['section:experience'],
      futurePluginState: { density: 'editorial', version: 2 },
    });
    expect(resetResumeVisualDesign(reset)).toBe(reset);
  });
});
