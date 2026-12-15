/**
 * Shared job-detail sections.
 *
 * Every component here is presentational — it takes data and renders it, and
 * never fetches. The job search drawer (shell/hub/job-search/JobDetailDrawer.tsx)
 * composes the sections; résumé and apply screens reuse the skill hover.
 * Anything that needs a session (application kit, apply, credits) stays in the
 * drawer.
 */

export { JobFactsRail } from './JobFactsRail';
export { JobLifeTimeline } from './JobLifeTimeline';
export { JobSectionList } from './JobSectionList';
export { JobSignalsCard } from './JobSignalsCard';
export { RequirementChecklist } from './RequirementChecklist';
export { hasStructuredContent, resolveJobIntel } from './jobIntel';
export { SkillHoverProvider, SkillHoverZone, SkillChipMark } from './TechSkillHover';
