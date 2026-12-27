import { useId, type ReactNode } from 'react';
import { EyeIcon, PenLineIcon, RefreshCwIcon } from 'lucide-react';
import { TemplateFields, TemplateText, templateFieldId } from '@linearbits/shared/templates/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { cn } from '@/lib/utils/cn';
import { JobsSegmented, type JobsSegment } from '@jobs/design/components/JobsCommandRow';
import { APPLY_BTN_SOFT, APPLY_INPUT, APPLY_LABEL, APPLY_TEXTAREA } from '../applyUi';
import { wordCount } from './jobTemplates';
import type { WritingDraft } from './useWritingDraft';

export type WritingView = 'preview' | 'edit';

const VIEWS = [
  { id: 'preview', label: 'Preview', icon: EyeIcon },
  { id: 'edit', label: 'Edit text', icon: PenLineIcon },
] as const satisfies readonly JobsSegment<WritingView>[];

/** "3 details to fill in", as a button that goes to the first one. */
function GapCount({
  draft,
  onPick,
}: {
  readonly draft: WritingDraft;
  readonly onPick: (key: string | null) => void;
}) {
  const [first] = draft.gaps;
  if (!first) return <span className="text-good">Nothing left to fill in</span>;
  const count = draft.gaps.length;
  return (
    <button
      type="button"
      tabIndex={0}
      onClick={() => onPick(first.key)}
      className="rounded-sm font-medium text-warn underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
    >
      {count} {count === 1 ? 'detail' : 'details'} to fill in
    </button>
  );
}

/**
 * A form for what changes beside the finished text. A gap in the text leads to
 * its field, and "Edit text" opens the words themselves.
 */
export function WritingEditor({
  draft,
  view,
  onViewChange,
  hasSubject,
  isEmail,
  to,
  limit,
  contextLabel = 'From this job',
  above,
  notes,
}: {
  readonly draft: WritingDraft;
  readonly view: WritingView;
  readonly onViewChange: (view: WritingView) => void;
  /** Show a subject line even while it is empty. */
  readonly hasSubject: boolean;
  readonly isEmail: boolean;
  readonly to?: string | undefined;
  readonly limit?: number | undefined;
  /** Where the screen's own values come from. */
  readonly contextLabel?: string | undefined;
  /** Sits on top of the form, such as the tracked-role picker. */
  readonly above?: ReactNode;
  readonly notes?: ReactNode;
}) {
  const prefix = useId();
  const { push } = useToast();
  const { subject, body } = draft.text;
  const chars = [...body].length;
  const overLimit = limit !== undefined && chars > limit;
  const words = wordCount(body);
  const hasForm = draft.variables.length > 0;

  const goToField = (key: string | null) => {
    const field = key ? document.getElementById(templateFieldId(prefix, key)) : null;
    if (field) {
      field.focus();
      field.scrollIntoView?.({ block: 'center' });
      return;
    }
    // A gap the form does not know was typed by hand, so it is finished by hand.
    onViewChange('edit');
    requestAnimationFrame(() => document.getElementById(`${prefix}-draft`)?.focus());
  };

  const refill = () => {
    const undo = draft.refill();
    push('Text written again from the template', 'info', { label: 'Undo', onClick: undo });
  };

  return (
    <div
      className={cn(
        'grid min-w-0 items-start',
        (hasForm || above) && 'lg:grid-cols-[minmax(17rem,24rem)_minmax(0,1fr)]',
      )}
    >
      {hasForm || above ? (
        <section aria-label="Details to fill in" className="flex min-w-0 flex-col gap-4 p-4">
          {above}
          {hasForm ? (
            <TemplateFields
              variables={draft.variables}
              resolved={draft.resolved}
              onChange={draft.setValue}
              onReset={draft.resetValue}
              contextLabel={contextLabel}
              idPrefix={prefix}
            />
          ) : null}
        </section>
      ) : null}
      <section
        aria-label="Your text"
        className={cn(
          'flex min-w-0 flex-col gap-2.5 bg-[var(--jobs-muted-fill)] p-4',
          (hasForm || above) &&
            'border-[var(--jobs-hairline)] max-lg:border-t lg:sticky lg:top-0 lg:min-h-full lg:border-s',
        )}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <JobsSegmented
            label="Text view"
            size="sm"
            value={view}
            options={VIEWS}
            onChange={onViewChange}
          />
          <p
            aria-live="polite"
            className="m-0 ms-auto flex flex-wrap items-center gap-x-2 text-[12px] tabular-nums text-ink3"
          >
            <span className={cn(overLimit && 'font-semibold text-bad')}>
              {limit === undefined
                ? `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`
                : `${chars.toLocaleString()} / ${limit} characters`}
            </span>
            <GapCount draft={draft} onPick={goToField} />
          </p>
        </div>

        {draft.behind ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-3 py-2 text-[12px] text-ink2"
          >
            <span className="min-w-[min(100%,14rem)] flex-1">
              You changed the words yourself, so your last change in the form is not in the text.
            </span>
            <button type="button" tabIndex={0} onClick={refill} className={APPLY_BTN_SOFT}>
              <RefreshCwIcon className="size-3.5" aria-hidden />
              Write it again
            </button>
          </div>
        ) : null}

        <div
          hidden={view !== 'preview'}
          className="min-w-0 rounded-lg border border-[var(--jobs-hairline)] bg-panel"
        >
          {isEmail || hasSubject ? (
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-[var(--jobs-hairline)] px-4 py-2.5 text-[13px]">
              {to ? (
                <>
                  <dt className="text-ink3">To</dt>
                  <dd className="m-0 truncate text-ink2">{to}</dd>
                </>
              ) : null}
              <dt className="text-ink3">Subject</dt>
              <dd className="m-0 font-medium">
                {subject ? (
                  <TemplateText segments={draft.segments.subject} onPickGap={goToField} />
                ) : (
                  <span className="font-normal text-ink3">No subject</span>
                )}
              </dd>
            </dl>
          ) : null}
          <div className="px-4 py-3.5">
            {body.trim() ? (
              <TemplateText segments={draft.segments.body} onPickGap={goToField} />
            ) : (
              <p className="m-0 text-[13px] text-ink3">Nothing written yet.</p>
            )}
          </div>
        </div>

        <div hidden={view !== 'edit'} className="flex min-w-0 flex-col gap-2.5">
          {isEmail || hasSubject ? (
            <label className="block">
              <span className={APPLY_LABEL}>Subject</span>
              <input
                value={subject}
                placeholder="Following up on my application"
                onChange={(event) => draft.edit({ subject: event.target.value })}
                className={cn(APPLY_INPUT, 'mt-1 font-medium')}
              />
            </label>
          ) : null}
          <label className="block">
            <span className={APPLY_LABEL}>Draft</span>
            <textarea
              id={`${prefix}-draft`}
              value={body}
              rows={14}
              placeholder="Write here"
              onChange={(event) => draft.edit({ body: event.target.value })}
              className={cn(APPLY_TEXTAREA, 'mt-1 min-h-56 resize-y font-[inherit]')}
            />
          </label>
          {draft.editedByHand ? (
            <button
              type="button"
              tabIndex={0}
              onClick={refill}
              className="self-start rounded-sm text-[12px] font-medium text-ink3 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              Undo my changes to the words
            </button>
          ) : null}
        </div>
        {notes}
      </section>
    </div>
  );
}
