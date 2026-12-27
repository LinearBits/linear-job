import {
  AccessibilityIcon,
  BarChart3Icon,
  BracesIcon,
  BugIcon,
  CompassIcon,
  CpuIcon,
  DatabaseIcon,
  FlaskConicalIcon,
  GraduationCapIcon,
  HeadsetIcon,
  LandmarkIcon,
  NetworkIcon,
  PenToolIcon,
  ServerCogIcon,
  ServerIcon,
  ShieldCheckIcon,
  ShuffleIcon,
  SmartphoneIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { TemplateThumb } from '../workspace/StudioCard';
import type { ResumeTemplateId } from '../ResumeTemplate';
import type { RoleBlueprint, RoleId } from './roleBlueprint';

export const STARTER_ICONS: Record<RoleId, LucideIcon> = {
  backend: ServerIcon,
  staff: NetworkIcon,
  llm: CpuIcon,
  'product-fullstack': BracesIcon,
  frontend: AccessibilityIcon,
  'site-reliability': ServerCogIcon,
  'data-engineer': DatabaseIcon,
  'data-analyst': BarChart3Icon,
  mobile: SmartphoneIcon,
  'test-automation': BugIcon,
  security: ShieldCheckIcon,
  'support-engineer': HeadsetIcon,
  'product-manager': CompassIcon,
  'engineering-manager': UsersIcon,
  'product-designer': PenToolIcon,
  'new-graduate': GraduationCapIcon,
  'career-change': ShuffleIcon,
  researcher: FlaskConicalIcon,
  'government-it': LandmarkIcon,
};

/** The small picture beside a starter's name: its drawing, or its icon on a tint. */
export function StarterMark({ role, className }: { role: RoleBlueprint; className?: string }) {
  const Icon = STARTER_ICONS[role.id];
  return role.art ? (
    <img src={role.art} alt="" loading="lazy" className={className} />
  ) : (
    <span className={`resume-starter-mark ${className ?? ''}`} aria-hidden>
      <Icon size={18} />
    </span>
  );
}

/** The large picture on a starter's card: its drawing, or the page it creates. */
export function StarterCover({ role }: { role: RoleBlueprint }) {
  return role.art ? (
    <img src={role.art} alt="" width="800" height="450" draggable={false} />
  ) : (
    <TemplateThumb
      mapping={role.mapping}
      templateId={role.mapping.templateId as ResumeTemplateId}
    />
  );
}
