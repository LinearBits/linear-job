import {
  BrainCircuitIcon,
  CloudIcon,
  Code2Icon,
  DatabaseIcon,
  FlaskConicalIcon,
  LayersIcon,
  LayoutTemplateIcon,
  NetworkIcon,
  ServerIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  UsersIcon,
  WrenchIcon,
  type LucideIcon,
} from 'lucide-react';
import type { RoleCategory } from '@jobs/lib/types/roleTaxonomy';
import type { JobsHue } from './jobsHue';

/** Each tech role category's icon and hue, shared by chips, filters, and charts. */
export const ROLE_VISUALS: Readonly<Record<RoleCategory, { icon: LucideIcon; hue: JobsHue }>> = {
  software: { icon: Code2Icon, hue: 'sky' },
  frontend: { icon: LayoutTemplateIcon, hue: 'fuchsia' },
  backend: { icon: ServerIcon, hue: 'indigo' },
  fullstack: { icon: LayersIcon, hue: 'violet' },
  mobile: { icon: SmartphoneIcon, hue: 'rose' },
  data: { icon: DatabaseIcon, hue: 'cyan' },
  ai: { icon: BrainCircuitIcon, hue: 'violet' },
  devops: { icon: CloudIcon, hue: 'sky' },
  security: { icon: ShieldCheckIcon, hue: 'emerald' },
  qa: { icon: FlaskConicalIcon, hue: 'amber' },
  it_ops: { icon: WrenchIcon, hue: 'orange' },
  architect: { icon: NetworkIcon, hue: 'teal' },
  leadership: { icon: UsersIcon, hue: 'rose' },
};
