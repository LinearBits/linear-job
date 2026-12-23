import { useState, type FormEvent } from 'react';
import { ListChecksIcon } from 'lucide-react';
import { fillTemplateField, hasTemplateFields, templateFields } from './starterTemplates';
import { APPLY_BTN_SECONDARY, APPLY_INPUT } from './applyUi';

export function TemplateFieldGuide({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const fields = templateFields(value);
  const field = fields[0];
  // After a detail is added, the next prompt takes focus instead of dropping it on the page.
  const [focusNext, setFocusNext] = useState(false);
  if (!hasTemplateFields(value)) return null;

  return (
    <div className="rounded-lg border border-[var(--jobs-hairline)] p-3">
      <div className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
        <ListChecksIcon className="size-3.5 text-ink3" aria-hidden />
        Complete your sample
        {fields.length > 0 ? (
          <span
            aria-live="polite"
            className="ml-auto text-[12px] font-normal tabular-nums text-ink3"
          >
            {fields.length} {fields.length === 1 ? 'detail' : 'details'} left
          </span>
        ) : null}
      </div>
      {field ? (
        <>
          <TemplateFieldPrompt
            key={field}
            value={value}
            field={field}
            autoFocus={focusNext}
            onChange={(next) => {
              setFocusNext(true);
              onChange(next);
            }}
          />
          {fields.length > 1 ? (
            <div className="mt-2 flex flex-wrap items-center gap-1 text-[length:var(--fs-2xs)] text-ink3">
              <span>Remaining:</span>
              {fields.slice(1, 5).map((f) => (
                <span key={f} className="rounded bg-panel2 px-1.5 py-0.5 text-ink2">
                  {f.slice(2, -2).trim()}
                </span>
              ))}
              {fields.length > 5 ? <span>+{fields.length - 5} more</span> : null}
            </div>
          ) : null}
        </>
      ) : (
        <p className="mt-1 text-[length:var(--fs-2xs)] text-warn">
          An unfinished template marker remains. Edit it in the draft to continue.
        </p>
      )}
    </div>
  );
}

function TemplateFieldPrompt({
  value,
  field,
  autoFocus,
  onChange,
}: {
  value: string;
  field: string;
  autoFocus: boolean;
  onChange: (value: string) => void;
}) {
  const [detail, setDetail] = useState('');
  const applyDetail = (event: FormEvent) => {
    event.preventDefault();
    if (!detail.trim() || hasTemplateFields(detail)) return;
    onChange(fillTemplateField(value, field, detail));
  };

  return (
    <form className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={applyDetail}>
      <label className="min-w-0 flex-1 text-[length:var(--fs-2xs)] text-ink2">
        <span className="mb-1 block">{field.slice(2, -2).trim()}</span>
        <input
          className={APPLY_INPUT}
          value={detail}
          onChange={(event) => setDetail(event.target.value)}
          placeholder="Enter your own detail"
          autoComplete="off"
          autoFocus={autoFocus}
        />
      </label>
      <button
        tabIndex={0}
        type="submit"
        className={APPLY_BTN_SECONDARY}
        disabled={!detail.trim() || hasTemplateFields(detail)}
      >
        Add detail
      </button>
    </form>
  );
}
