import { Suspense, lazy, useState } from 'react';
import { BookmarkPlusIcon, LayoutTemplateIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Btn } from '@linearbits/design/ui/formControls';
import type { TextTemplateSource } from './TextTemplateDialog';

const TextTemplateDialog = lazy(() =>
  import('./TextTemplateDialog').then((module) => ({ default: module.TextTemplateDialog })),
);

const SAVE = 'Save as template';

/** "Templates" and "Save as template" for one text box. */
export function TextTemplateTools({
  disabled = false,
  untouched,
  className,
  label = 'Templates',
  only,
  iconOnly = false,
  ...source
}: TextTemplateSource & {
  readonly disabled?: boolean | undefined;
  /** Starter text the app put in the box. It counts as empty. */
  readonly untouched?: string | undefined;
  readonly className?: string | undefined;
  readonly label?: string | undefined;
  /** Shows one of the two buttons, for places that split them. */
  readonly only?: 'templates' | 'save' | undefined;
  /** Draws the buttons without words, for rows with no room. */
  readonly iconOnly?: boolean | undefined;
}) {
  const [open, setOpen] = useState<'gallery' | 'save' | null>(null);
  const written = source.value.trim();
  const value = untouched !== undefined && written === untouched.trim() ? '' : source.value;
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {only !== 'save' ? (
        <Btn
          size="xs"
          disabled={disabled}
          aria-haspopup="dialog"
          icon={<LayoutTemplateIcon className="size-3.5" aria-hidden />}
          onClick={() => setOpen('gallery')}
          {...(iconOnly ? { 'aria-label': label, title: label } : { children: label })}
        />
      ) : null}
      {only !== 'templates' && value.trim() ? (
        <Btn
          size="xs"
          variant="quiet"
          disabled={disabled}
          aria-haspopup="dialog"
          icon={<BookmarkPlusIcon className="size-3.5" aria-hidden />}
          onClick={() => setOpen('save')}
          {...(iconOnly ? { 'aria-label': SAVE, title: SAVE } : { children: SAVE })}
        />
      ) : null}
      {open ? (
        // React passes a submit in the dialog up to the form around these buttons.
        <div className="contents" onSubmit={(event) => event.stopPropagation()}>
          <Suspense
            fallback={
              <span role="status" className="text-[12px] text-ink3">
                Loading templates…
              </span>
            }
          >
            <TextTemplateDialog
              {...source}
              value={value}
              start={open}
              onClose={() => setOpen(null)}
            />
          </Suspense>
        </div>
      ) : null}
    </div>
  );
}
