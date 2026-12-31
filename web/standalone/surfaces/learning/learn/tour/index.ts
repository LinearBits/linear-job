import { JOBS_TOUR_ANCHORS } from './pages/jobsAnchors';

export const TOUR_ANCHORS = {
  ...JOBS_TOUR_ANCHORS,
} as const;

export function tourAnchor(id: string): { 'data-tour': string } {
  return { 'data-tour': id };
}
