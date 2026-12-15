import {
  BrainCircuit,
  Cloud,
  Code2,
  Database,
  FlaskConical,
  Layers,
  LayoutTemplate,
  Network,
  Server,
  ShieldCheck,
  Smartphone,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { RoleCategory } from '@jobs/lib/types/roleTaxonomy';
import type { JobsHue } from './jobsHue';

/** Each tech role category's icon and hue, shared by chips, filters, and charts. */
export const ROLE_VISUALS: Readonly<Record<RoleCategory, { icon: LucideIcon; hue: JobsHue }>> = {
  software: { icon: Code2, hue: 'sky' },
  frontend: { icon: LayoutTemplate, hue: 'fuchsia' },
  backend: { icon: Server, hue: 'indigo' },
  fullstack: { icon: Layers, hue: 'violet' },
  mobile: { icon: Smartphone, hue: 'rose' },
  data: { icon: Database, hue: 'cyan' },
  ai: { icon: BrainCircuit, hue: 'violet' },
  devops: { icon: Cloud, hue: 'sky' },
  security: { icon: ShieldCheck, hue: 'emerald' },
  qa: { icon: FlaskConical, hue: 'amber' },
  it_ops: { icon: Wrench, hue: 'orange' },
  architect: { icon: Network, hue: 'teal' },
  leadership: { icon: Users, hue: 'rose' },
};
