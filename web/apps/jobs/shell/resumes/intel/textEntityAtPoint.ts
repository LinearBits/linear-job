import {
  textEntityAtPoint as termAtPoint,
  type TextEntityHit,
} from '@/shell/resume-insight/textEntityAtPoint';
import { findEntitySpans } from '@jobs/shell/jobs/data/skillSpans';

/** The skill or job title under the pointer, by the shared vocabulary alone. */
export function textEntityAtPoint(root: HTMLElement, x: number, y: number): TextEntityHit | null {
  return termAtPoint(root, x, y, findEntitySpans);
}
