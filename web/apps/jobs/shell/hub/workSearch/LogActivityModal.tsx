import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  ClipboardListIcon,
  FileCheck2Icon,
  FolderGit2Icon,
  HelpCircleIcon,
  SparklesIcon,
  UsersIcon,
  VideoIcon,
} from 'lucide-react';
import {
  DialogShortcutHint,
  DialogStepFooter,
  DialogStepTabs,
  dialogTabPanelProps,
  PillChoiceGroup,
  QuickFillChips,
  useDialogSubmitShortcut,
  useDialogTabs,
  type DialogStepTabItem,
} from '@linearbits/design/ui/DialogStudio';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { cn } from '@/lib/utils/cn';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useGuardedClose } from '@jobs/hooks/useGuardedClose';
import { SuggestionChips } from '../templates/Suggestions';
import { ACTIVITY_SUGGESTIONS } from './activitySuggestions';
import {
  ACTIVITY_CATEGORIES,
  type ManualActivityCategory,
  type ManualActivityMethod,
  type ManualActivityOwner,
  type ManualWorkSearchActivity,
} from './manualActivities';
import { toIsoDate, type IsoDate } from './workSearchEntries';
import { saveActivity } from './workSearchStore';

interface LogActivityModalProps {
  owner: ManualActivityOwner;
  defaultDate?: IsoDate | undefined;
  initialActivity?: ManualWorkSearchActivity | undefined;
  onSaved?: (activity: ManualWorkSearchActivity) => void;
  onClose: () => void;
}

const CATEGORY_LIST: Array<{ id: ManualActivityCategory; label: string; icon: typeof UsersIcon }> =
  [
    { id: 'application', label: 'Application', icon: FileCheck2Icon },
    { id: 'interview', label: 'Interview', icon: VideoIcon },
    { id: 'networking', label: 'Networking', icon: UsersIcon },
    { id: 'job_fair', label: 'Job fair', icon: SparklesIcon },
    { id: 'workshop', label: 'Workshop', icon: FolderGit2Icon },
    { id: 'other', label: 'Other', icon: HelpCircleIcon },
  ];

const METHOD_OPTIONS: Array<{ value: ManualActivityMethod; label: string }> = [
  { value: 'Online', label: 'Online or job board' },
  { value: 'In-person', label: 'In person' },
  { value: 'Email', label: 'Email' },
  { value: 'Phone', label: 'Phone call' },
  { value: 'Video', label: 'Video call' },
];

const MAX_TEXT = 200;
const MAX_NOTES = 1000;

export function todayIso(now = new Date()): IsoDate {
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

type Field = 'date' | 'organization' | 'roleOrTopic';

/** Field-level problems, in the order the form shows them. */
export function validateActivity(
  input: { date: string; organization: string; roleOrTopic: string },
  today: IsoDate,
): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) errors.date = 'Pick the date you did this.';
  else if (input.date > today)
    errors.date = 'Log activities you have already done, not future ones.';
  if (!input.organization.trim()) errors.organization = 'Add the employer or organization.';
  if (!input.roleOrTopic.trim())
    errors.roleOrTopic = 'Add the job title or what the event was about.';
  return errors;
}

const inputClass =
  'h-10 w-full rounded-lg border border-edge bg-panel px-3 text-[length:var(--fs-sm)] text-ink outline-none transition-colors placeholder:text-ink3 focus:border-edge2 focus:ring-2 focus:ring-[var(--jh-glow,var(--accent))] aria-[invalid=true]:border-bad';
const labelClass = 'mb-1 block text-[length:var(--fs-xs)] font-medium text-ink2';

export function LogActivityModal({
  owner,
  defaultDate,
  initialActivity,
  onSaved,
  onClose,
}: LogActivityModalProps) {
  const runtime = useAppRuntime();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const modalRef = useRef<HTMLDivElement>(null);
  useBodyScrollLock(true);

  const today = todayIso();
  const editing = Boolean(initialActivity);
  const [category, setCategory] = useState<ManualActivityCategory>(
    initialActivity?.category ?? 'application',
  );
  // A week's "log for this week" can pass a week ending still ahead of today.
  const [date, setDate] = useState<IsoDate>(() => {
    const start = initialActivity?.date ?? defaultDate ?? today;
    return start > today ? today : start;
  });
  const [organization, setOrganization] = useState(initialActivity?.organization ?? '');
  const [roleOrTopic, setRoleOrTopic] = useState(initialActivity?.roleOrTopic ?? '');
  const [contactPerson, setContactPerson] = useState(initialActivity?.contactPerson ?? '');
  const [method, setMethod] = useState<ManualActivityMethod>(initialActivity?.method ?? 'Online');
  const [result, setResult] = useState(
    initialActivity?.result ?? ACTIVITY_CATEGORIES[category].defaultResult,
  );
  // The result follows the type until the reader types their own.
  const [resultEdited, setResultEdited] = useState(editing);
  const [notes, setNotes] = useState(initialActivity?.notes ?? '');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [saveError, setSaveError] = useState('');
  const fields = JSON.stringify([
    category,
    date,
    organization,
    roleOrTopic,
    contactPerson,
    method,
    result,
    notes,
  ]);
  const [initialFields] = useState(fields);
  const panel = useGuardedClose(onClose, {
    dirty: fields !== initialFields,
    discardBody: 'This activity has not been saved.',
  });
  const close = () => void panel.close();
  const suggested = ACTIVITY_SUGGESTIONS[category];
  useFocusTrap(true, modalRef, { onEscape: close, initialFocusSelector: '[data-autofocus]' });

  const fieldId = (field: string) => `${baseId}-${field}`;
  const errorProps = (field: Field) =>
    errors[field]
      ? { 'aria-invalid': true as const, 'aria-describedby': fieldId(`${field}-error`) }
      : {};

  const pickCategory = (id: ManualActivityCategory) => {
    setCategory(id);
    if (!resultEdited) setResult(ACTIVITY_CATEGORIES[id].defaultResult);
  };

  const onCategoryKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = CATEGORY_LIST.findIndex((c) => c.id === category);
    const next = CATEGORY_LIST[(index + step + CATEGORY_LIST.length) % CATEGORY_LIST.length]!;
    pickCategory(next.id);
    modalRef.current?.querySelector<HTMLButtonElement>(`[data-category="${next.id}"]`)?.focus();
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateActivity({ date, organization, roleOrTopic }, today);
    setErrors(found);
    const firstBad = (['date', 'organization', 'roleOrTopic'] as const).find((f) => found[f]);
    if (firstBad) {
      if (tabs.activeTab !== 'activity') {
        tabs.setActiveTab('activity');
        window.requestAnimationFrame(() => document.getElementById(fieldId(firstBad))?.focus());
      } else {
        document.getElementById(fieldId(firstBad))?.focus();
      }
      return;
    }
    const saved = saveActivity(runtime, owner, {
      ...(initialActivity ? { id: initialActivity.id } : {}),
      date,
      category,
      organization: organization.trim().slice(0, MAX_TEXT),
      roleOrTopic: roleOrTopic.trim().slice(0, MAX_TEXT),
      contactPerson: contactPerson.trim().slice(0, MAX_TEXT) || undefined,
      method,
      result: result.trim().slice(0, MAX_TEXT) || ACTIVITY_CATEGORIES[category].defaultResult,
      notes: notes.trim().slice(0, MAX_NOTES) || undefined,
    });
    if (!saved) {
      setSaveError(
        'This browser would not save the activity (storage is full or blocked). Free some space and try again.',
      );
      return;
    }
    onSaved?.(saved);
    onClose();
  };

  const handleSubmitShortcut = useDialogSubmitShortcut(() => {
    formRef.current?.requestSubmit();
  });
  const formRef = useRef<HTMLFormElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const tabIds = useMemo(() => ['activity', 'outcome'] as const, []);
  const tabs = useDialogTabs(tabIds, { resetKey: initialActivity?.id ?? 'new' });
  const activityErrCount = (['date', 'organization', 'roleOrTopic'] as const).filter(
    (k) => errors[k],
  ).length;
  const activityReady = Boolean(date && organization.trim() && roleOrTopic.trim());
  const outcomeCount = (contactPerson.trim() ? 1 : 0) + (notes.trim() ? 1 : 0);
  const stepTabItems: readonly DialogStepTabItem<'activity' | 'outcome'>[] = [
    {
      id: 'activity',
      label: 'Activity',
      description:
        activityErrCount > 0
          ? `${activityErrCount} ${activityErrCount === 1 ? 'error' : 'errors'}`
          : activityReady
            ? ACTIVITY_CATEGORIES[category].label
            : 'Required',
      status: activityErrCount > 0 ? 'error' : activityReady ? 'complete' : 'pending',
    },
    {
      id: 'outcome',
      label: 'Outcome & Notes',
      description: result.trim() || (outcomeCount > 0 ? `${outcomeCount} added` : 'Optional'),
      status: outcomeCount > 0 || resultEdited ? 'complete' : 'optional',
    },
  ];
  const selectTab = (next: 'activity' | 'outcome') => {
    tabs.setActiveTab(next);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };

  return (
    <div className="jobs-dialog-backdrop fixed inset-0 z-[var(--z-modal,100)] flex items-end justify-center motion-safe:animate-fade-in sm:items-center sm:p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={close}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleSubmitShortcut}
        className="jobs-dialog relative flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-b-none motion-safe:animate-dialog-in sm:rounded-b-[calc(var(--radius)+0.5rem)]"
      >
        <JobsDialogHeader
          titleId={titleId}
          title={editing ? 'Edit activity' : 'Log a work-search activity'}
          description="Counts toward your weekly requirement and goes into your exported record."
          icon={ClipboardListIcon}
          onClose={close}
        />

        <DialogStepTabs
          idPrefix={baseId}
          aria-label="Activity sections"
          items={stepTabItems}
          value={tabs.activeTab}
          onChange={selectTab}
        />

        <form
          ref={formRef}
          id={`${baseId}-form`}
          noValidate
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col"
          aria-describedby={saveError ? fieldId('save-error') : undefined}
        >
          <div ref={bodyRef} className="jobs-dialog__body min-h-0 flex-1 space-y-4 overflow-y-auto">
            {saveError ? (
              <p
                id={fieldId('save-error')}
                role="alert"
                className="rounded-lg border border-edge border-s-2 border-s-bad bg-panel2 px-3 py-2 text-[length:var(--fs-xs)] text-ink"
              >
                {saveError}
              </p>
            ) : null}

            {tabs.activeTab === 'activity' ? (
              <div className="space-y-4" {...dialogTabPanelProps(baseId, 'activity')}>
                <fieldset>
                  <legend className={labelClass}>Type of activity</legend>
                  <div
                    role="radiogroup"
                    aria-label="Type of activity"
                    className="grid grid-cols-3 gap-1.5 sm:grid-cols-6"
                    onKeyDown={onCategoryKey}
                  >
                    {CATEGORY_LIST.map(({ id, label, icon: Icon }) => {
                      const selected = category === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          tabIndex={selected ? 0 : -1}
                          data-category={id}
                          {...(selected ? { 'data-autofocus': true } : {})}
                          onClick={() => pickCategory(id)}
                          className={cn(
                            'flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-1.5 text-center text-[length:var(--fs-xs)] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow,var(--accent))]',
                            selected
                              ? 'border-[var(--jh-line,var(--border))] bg-[var(--jh-soft,var(--panel-2))] font-semibold text-[var(--jh-ink,var(--text))]'
                              : 'border-edge bg-panel text-ink2 hover:border-edge2',
                          )}
                        >
                          <Icon className="size-4 shrink-0" aria-hidden />
                          <span className="w-full truncate">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="flex flex-col gap-3">
                  <div>
                    <label htmlFor={fieldId('date')} className={labelClass}>
                      Date{' '}
                      <span aria-hidden className="text-bad">
                        *
                      </span>
                    </label>
                    <input
                      id={fieldId('date')}
                      type="date"
                      required
                      max={today}
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      className={inputClass}
                      {...errorProps('date')}
                    />
                    <QuickFillChips
                      label="Quick dates"
                      className="mt-1.5"
                      activeValue={date}
                      onPick={(val) => setDate(val as IsoDate)}
                      options={[
                        { label: 'Today', value: today },
                        {
                          label: 'Yesterday',
                          value: (() => {
                            const y = new Date();
                            y.setDate(y.getDate() - 1);
                            return todayIso(y);
                          })(),
                        },
                      ]}
                    />
                    {errors.date ? (
                      <p
                        id={fieldId('date-error')}
                        className="mt-1 text-[length:var(--fs-xs)] text-bad"
                      >
                        {errors.date}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <span className={labelClass}>How you made contact</span>
                    <PillChoiceGroup
                      aria-label="How you made contact"
                      value={method}
                      onChange={(val) => setMethod(val as ManualActivityMethod)}
                      options={METHOD_OPTIONS.map((option) => ({
                        value: option.value,
                        label: option.label,
                      }))}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor={fieldId('organization')} className={labelClass}>
                    Employer or organization{' '}
                    <span aria-hidden className="text-bad">
                      *
                    </span>
                  </label>
                  <input
                    id={fieldId('organization')}
                    type="text"
                    required
                    maxLength={MAX_TEXT}
                    autoComplete="organization"
                    placeholder={suggested.organization}
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    className={inputClass}
                    {...errorProps('organization')}
                  />
                  {errors.organization ? (
                    <p
                      id={fieldId('organization-error')}
                      className="mt-1 text-[length:var(--fs-xs)] text-bad"
                    >
                      {errors.organization}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor={fieldId('roleOrTopic')} className={labelClass}>
                    Job title or event{' '}
                    <span aria-hidden className="text-bad">
                      *
                    </span>
                  </label>
                  <input
                    id={fieldId('roleOrTopic')}
                    type="text"
                    required
                    maxLength={MAX_TEXT}
                    placeholder={suggested.roleOrTopic}
                    value={roleOrTopic}
                    onChange={(e) => setRoleOrTopic(e.target.value)}
                    className={inputClass}
                    {...errorProps('roleOrTopic')}
                  />
                  {errors.roleOrTopic ? (
                    <p
                      id={fieldId('roleOrTopic-error')}
                      className="mt-1 text-[length:var(--fs-xs)] text-bad"
                    >
                      {errors.roleOrTopic}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="space-y-4" {...dialogTabPanelProps(baseId, 'outcome')}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor={fieldId('contact')} className={labelClass}>
                      Person you contacted <span className="font-normal text-ink3">(optional)</span>
                    </label>
                    <input
                      id={fieldId('contact')}
                      type="text"
                      maxLength={MAX_TEXT}
                      placeholder={suggested.contact}
                      value={contactPerson}
                      onChange={(e) => setContactPerson(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor={fieldId('result')} className={labelClass}>
                      Result
                    </label>
                    <input
                      id={fieldId('result')}
                      type="text"
                      maxLength={MAX_TEXT}
                      placeholder={suggested.results[1]}
                      value={result}
                      onChange={(e) => {
                        setResult(e.target.value);
                        setResultEdited(true);
                      }}
                      className={inputClass}
                    />
                  </div>
                  <SuggestionChips
                    label="Common results"
                    className="sm:col-span-2"
                    options={suggested.results}
                    value={result}
                    onPick={(picked) => {
                      setResult(picked);
                      setResultEdited(picked !== ACTIVITY_CATEGORIES[category].defaultResult);
                    }}
                  />
                </div>

                <div>
                  <label htmlFor={fieldId('notes')} className={labelClass}>
                    Notes or confirmation number{' '}
                    <span className="font-normal text-ink3">(optional)</span>
                  </label>
                  <textarea
                    id={fieldId('notes')}
                    rows={3}
                    maxLength={MAX_NOTES}
                    placeholder={suggested.notes}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className={cn(inputClass, 'h-auto min-h-20 resize-y py-2')}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="jobs-dialog__foot">
            <DialogStepFooter
              stepIndex={tabs.stepIndex}
              stepCount={tabs.stepCount}
              nextStepLabel={tabs.nextTabId === 'outcome' ? 'Outcome & Notes' : undefined}
              onBack={() => selectTab('activity')}
              onNext={() => selectTab('outcome')}
              onCancel={close}
              leading={<DialogShortcutHint label="to save" />}
              formId={`${baseId}-form`}
              submitLabel={editing ? 'Save changes' : 'Save activity'}
              allowEarlySubmit
            />
          </div>
        </form>
      </div>
    </div>
  );
}
