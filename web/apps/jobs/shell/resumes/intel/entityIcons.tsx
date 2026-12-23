// Role-category glyphs for the title intel popover. Skills use Learn's
// TechSkillIcon (brand marks from the Tech Encyclopedia) instead.

import {
  BrainCircuitIcon,
  BriefcaseIcon,
  BugIcon,
  Code2Icon,
  CompassIcon,
  DatabaseIcon,
  LayersIcon,
  LayoutTemplateIcon,
  MonitorIcon,
  ServerIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  UsersIcon,
  WorkflowIcon,
  type LucideIcon,
} from 'lucide-react';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';

const ROLE_ICONS: Record<RoleCategory, LucideIcon> = {
  ai: BrainCircuitIcon,
  architect: CompassIcon,
  frontend: LayoutTemplateIcon,
  backend: ServerIcon,
  fullstack: LayersIcon,
  mobile: SmartphoneIcon,
  devops: WorkflowIcon,
  data: DatabaseIcon,
  security: ShieldCheckIcon,
  software: Code2Icon,
  qa: BugIcon,
  it_ops: MonitorIcon,
  leadership: UsersIcon,
};

export function roleIcon(category: RoleCategory | null): LucideIcon {
  return category ? ROLE_ICONS[category] : BriefcaseIcon;
}
