import {
  BotIcon,
  BriefcaseBusinessIcon,
  Building2Icon,
  FileUserIcon,
  SquareKanbanIcon,
  type LucideIcon,
} from 'lucide-react';
import { resolveJobsRoute } from '@jobs/shell/nav/jobsNav';
import type { StudioPin } from './studioStore';

const PIN_KIND_ICONS: Record<Exclude<StudioPin['kind'], 'page'>, LucideIcon> = {
  job: BriefcaseBusinessIcon,
  application: SquareKanbanIcon,
  company: Building2Icon,
  resume: FileUserIcon,
  run: BotIcon,
};

/** A pinned page wears its page's icon; anything else wears its kind's. */
export function pinIcon(pin: StudioPin): LucideIcon {
  if (pin.kind !== 'page') return PIN_KIND_ICONS[pin.kind];
  return resolveJobsRoute(pin.to).icon;
}
