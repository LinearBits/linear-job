import type { KitValue, SectionKit } from './sectionKit';
import { cn } from '@/lib/utils/cn';
import { APPLY_TEXTAREA as FIELD } from '../applyUi';

/** Renders a SectionKit as labeled fields. Fully controlled — no internal state. */
export function SectionKitEditor({
  kit,
  value,
  onChange,
}: {
  kit: SectionKit;
  value: KitValue;
  onChange: (next: KitValue) => void;
}) {
  const setSection = (id: string, next: string) => onChange({ ...value, [id]: next });

  return (
    <div className="flex flex-col gap-3">
      {kit.sections.map((section) => {
        const isList = (section.kind ?? 'text') === 'list';
        return (
          <label key={section.id} className="flex flex-col gap-1">
            <span className="text-[length:var(--fs-2xs)] font-semibold text-ink2">
              {section.label}
              {section.optional ? ' · optional' : ''}
            </span>
            <textarea
              className={cn(FIELD, isList ? 'min-h-20' : 'min-h-16')}
              placeholder={section.hint}
              value={value[section.id] ?? ''}
              onChange={(event) => setSection(section.id, event.target.value)}
            />
            {isList ? (
              <span className="text-[length:var(--fs-2xs)] text-ink3">One item per line.</span>
            ) : null}
          </label>
        );
      })}
    </div>
  );
}
