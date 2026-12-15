// Role-category glyphs for the title intel popover. Skills use Learn's
// TechSkillIcon (brand marks from the Tech Encyclopedia) instead.

import {
  BrainCircuit,
  Briefcase,
  Bug,
  Code2,
  Compass,
  Database,
  Layers,
  LayoutTemplate,
  Monitor,
  Server,
  ShieldCheck,
  Smartphone,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';

const ROLE_ICONS: Record<RoleCategory, LucideIcon> = {
  ai: BrainCircuit,
  architect: Compass,
  frontend: LayoutTemplate,
  backend: Server,
  fullstack: Layers,
  mobile: Smartphone,
  devops: Workflow,
  data: Database,
  security: ShieldCheck,
  software: Code2,
  qa: Bug,
  it_ops: Monitor,
  leadership: Users,
};

export function roleIcon(category: RoleCategory | null): LucideIcon {
  return category ? ROLE_ICONS[category] : Briefcase;
}
