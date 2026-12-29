import type { ResumeBulletStyle, ResumeSectionId } from './data/resumesApi';

export const BULLET_SECTIONS: readonly ResumeSectionId[] = [
  'experience',
  'projects',
  'awards',
  'publications',
  'languages',
];

export const BULLET_GLYPHS: Record<ResumeBulletStyle, string> = {
  round: '•',
  square: '▪',
  dash: '–',
};
