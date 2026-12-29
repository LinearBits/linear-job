import type { ResumePresentation, ResumeSectionId } from '../data/resumesApi';
import { sectionLabel } from './editorModel';

export function SectionBulletStyle({
  section,
  presentation,
  onPresentationChange,
  className,
}: {
  section: ResumeSectionId;
  presentation: ResumePresentation;
  onPresentationChange: (patch: Partial<ResumePresentation>) => void;
  className: string;
}) {
  const label = sectionLabel(section);
  return (
    <label className={className}>
      {label}
      <select
        aria-label={`${label} bullet style`}
        value={presentation.sectionBulletStyles?.[section] ?? ''}
        onChange={(event) => {
          const styles = { ...presentation.sectionBulletStyles };
          const value = event.currentTarget.value;
          if (value === 'round' || value === 'square' || value === 'dash') {
            styles[section] = value;
          } else {
            delete styles[section];
          }
          onPresentationChange({
            sectionBulletStyles: Object.keys(styles).length ? styles : undefined,
          });
        }}
      >
        <option value="">Template default</option>
        <option value="round">• Round</option>
        <option value="square">▪ Square</option>
        <option value="dash">– Dash</option>
      </select>
    </label>
  );
}
