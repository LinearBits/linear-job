import {
  useId,
  useRef,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import {
  Btn,
  chromeText,
  cn,
  countOf,
  Field,
  focusRing,
  formatCount,
  TextArea,
  TextInput,
  useFocusRescue,
} from '@linearbits/sdk/ui';

/* The résumé editor's building blocks: labelled fields, titled sections, removable entries. */

export function Input({
  label,
  hint,
  ...props
}: { readonly label: string; readonly hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} {...(hint ? { hint } : {})}>
      <TextInput {...props} />
    </Field>
  );
}

export function Lines({
  label,
  hint,
  ...props
}: {
  readonly label: string;
  readonly hint?: string;
} & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Field label={label} {...(hint ? { hint } : {})}>
      <TextArea {...props} />
    </Field>
  );
}

export function EditorSection({
  title,
  count,
  addLabel,
  onAdd,
  children,
}: {
  readonly title: string;
  readonly count?: number | undefined;
  readonly addLabel?: string | undefined;
  readonly onAdd?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useFocusRescue(sectionRef, { fallback: headingRef });
  return (
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      className="flex flex-col gap-2.5 border-b border-edge pb-4 last:border-b-0"
    >
      <div className="flex items-center gap-2">
        <h3
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className={cn(chromeText.sm, focusRing, 'flex-1 font-semibold text-ink')}
        >
          {title}
          {typeof count === 'number' && (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  chromeText.tight,
                  'ms-1.5 rounded-full bg-[var(--eh-soft-2)] px-1.5 py-0.5 font-semibold text-[var(--eh-ink)] tabular-nums',
                )}
              >
                {formatCount(count)}
              </span>
              <span className="sr-only"> ({countOf(count, 'entry', 'entries')})</span>
            </>
          )}
        </h3>
        {onAdd && addLabel && (
          <Btn size="xs" icon={<PlusIcon className="size-3.5" />} onClick={onAdd}>
            {addLabel}
          </Btn>
        )}
      </div>
      {children}
    </section>
  );
}

export function Entry({
  legend,
  onRemove,
  children,
}: {
  readonly legend: string;
  readonly onRemove: () => void;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-2 rounded-[var(--radius)] border border-edge bg-panel2/40 px-2.5 pt-1 pb-2.5">
      <legend className="sr-only">{legend}</legend>
      <div className="flex items-center justify-between gap-2">
        <span aria-hidden="true" className={cn(chromeText.xs, 'font-semibold text-ink2')}>
          {legend}
        </span>
        <Btn
          size="xs"
          variant="danger"
          aria-label={`Remove ${legend.toLowerCase()}`}
          icon={<Trash2Icon className="size-3.5" />}
          onClick={onRemove}
        >
          Remove
        </Btn>
      </div>
      {children}
    </fieldset>
  );
}
