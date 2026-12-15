import {
  Bot,
  BriefcaseBusiness,
  Building2,
  FileUser,
  SquareKanban,
  type LucideIcon,
} from 'lucide-react';
import { resolveJobsRoute } from '@jobs/shell/nav/jobsNav';
import type { StudioPin } from './studioStore';

const PIN_KIND_ICONS: Record<Exclude<StudioPin['kind'], 'page'>, LucideIcon> = {
  job: BriefcaseBusiness,
  application: SquareKanban,
  company: Building2,
  resume: FileUser,
  run: Bot,
};

/** A pinned page wears its page's icon; anything else wears its kind's. */
export function pinIcon(pin: StudioPin): LucideIcon {
  if (pin.kind !== 'page') return PIN_KIND_ICONS[pin.kind];
  return resolveJobsRoute(pin.to).icon;
}
