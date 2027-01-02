import { useEffect, useMemo, useRef, useState } from 'react';
import { BellRingIcon, CalendarClockIcon, CheckIcon, Loader2Icon, TagIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import {
  CONTRACT_TYPE_LABELS,
  LEAD_SOURCE_LABELS,
  PRIORITY_LABELS,
  employmentTypeLabel,
} from '@jobs/shell/jobs/data/jobLabels';
import type {
  Application,
  ApplicationPatch,
  ApplicationPriority,
} from '@jobs/shell/jobs/data/jobsApi';
import { localDayAfter } from '../followUpDay';
import {
  followStored,
  leadForm,
  leadPatch,
  withPayCurrency,
  type LeadField,
  type LeadForm,
} from './leadDetailsForm';
import { useEditBase } from './useEditBase';

const FIELD =
  'h-8 w-full min-w-0 rounded-theme border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

const EMPLOYMENT_OPTIONS = [
  ['', 'Unspecified'],
  ['full_time', 'Full-time'],
  ['part_time', 'Part-time'],
  ['contract', 'Contract'],
  ['temporary', 'Temporary'],
  ['internship', 'Internship'],
] as const;

const CONTRACT_OPTIONS = [['', 'None / N/A'], ...Object.entries(CONTRACT_TYPE_LABELS)] as const;

const WORK_MODE_OPTIONS = [
  ['', 'Unspecified'],
  ['remote', 'Remote'],
  ['hybrid', 'Hybrid'],
  ['on_site', 'On-site'],
] as const;

const PRIORITY_OPTIONS: ReadonlyArray<[ApplicationPriority, string]> = [
  ['high', PRIORITY_LABELS.high ?? 'P1 · High'],
  ['medium', PRIORITY_LABELS.medium ?? 'P2 · Normal'],
  ['low', PRIORITY_LABELS.low ?? 'P3 · Low'],
];

const COMP_UNIT_OPTIONS = [
  ['', 'Unit'],
  ['year', '/year'],
  ['hour', '/hour'],
  ['month', '/month'],
  ['day', '/day'],
  ['week', '/week'],
] as const;

export function ApplicationLeadMetadataPanel({
  app,
  canWrite,
  onPatch,
}: {
  app: Application;
  canWrite: boolean;
  /** `base`: the row this edit started from, so a save notices changes made elsewhere meanwhile. */
  onPatch: (patch: ApplicationPatch, base?: Application) => Promise<boolean>;
}) {
  const stored = useMemo(() => leadForm(app), [app]);
  const [form, setForm] = useState(stored);
  const latestForm = useRef(form);
  latestForm.current = form;
  // Fields the member changed since their last save: these keep their draft when
  // the row changes elsewhere (or a refused save rolls it back); the rest follow it.
  const [edited, setEdited] = useState<ReadonlySet<LeadField>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [expanded, setExpanded] = useState(() =>
    Boolean(app.nextFollowUpAt || app.priority === 'high'),
  );
  const editBase = useEditBase(app, edited.size > 0 || saving);
  useUnsavedGuard(canWrite && Object.keys(leadPatch(form, stored, edited)).length > 0);

  useEffect(() => {
    setExpanded(Boolean(app.nextFollowUpAt || app.priority === 'high'));
    setEdited(new Set());
    // Reopen state follows the application shown, not every save of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id]);

  useEffect(() => {
    setForm((draft) => followStored(draft, stored, edited));
  }, [stored, edited]);

  useEffect(() => setSavedFlash(false), [app]);

  const edit =
    <K extends LeadField>(field: K) =>
    (value: LeadForm[K]) => {
      setForm((draft) => ({ ...draft, [field]: value }));
      setEdited((current) => (current.has(field) ? current : new Set(current).add(field)));
    };
  const {
    priority,
    employmentType,
    contractType,
    workMode,
    compMin,
    compMax,
    compUnit,
    leadSource,
    tagsText,
    nextFollowUp,
    nextAction,
  } = form;
  const setPriority = edit('priority');
  const setEmploymentType = edit('employmentType');
  const setContractType = edit('contractType');
  const setWorkMode = edit('workMode');
  const setCompMin = edit('compMin');
  const setCompMax = edit('compMax');
  const setCompUnit = edit('compUnit');
  const setLeadSource = edit('leadSource');
  const setTagsText = edit('tagsText');
  const setNextFollowUp = edit('nextFollowUp');
  const setNextAction = edit('nextAction');

  const save = async (override?: ApplicationPatch) => {
    if (!canWrite || saving) return;
    const sent = edited;
    const sentForm = form;
    const patch = override ?? withPayCurrency(leadPatch(form, stored, sent), form, app);
    if (!override && Object.keys(patch).length === 0) {
      setEdited(new Set());
      return;
    }
    setSaving(true);
    setSavedFlash(false);
    const ok = await onPatch(patch, override ? undefined : editBase.get());
    setSaving(false);
    if (ok) {
      if (!override) {
        // Saved: what it sent now follows the row; an edit made meanwhile stays.
        const stillEditing = (field: LeadField) =>
          !sent.has(field) || latestForm.current[field] !== sentForm[field];
        setEdited((current) => new Set([...current].filter(stillEditing)));
      }
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 2000);
    }
  };

  const summaryBits = [
    priority === 'high' ? 'P1' : priority === 'low' ? 'P3' : null,
    contractType
      ? (CONTRACT_TYPE_LABELS[contractType] ?? contractType)
      : employmentType
        ? employmentTypeLabel(employmentType)
        : null,
    leadSource ? (LEAD_SOURCE_LABELS[leadSource] ?? leadSource) : null,
    nextFollowUp ? `Follow up ${nextFollowUp}` : null,
  ].filter(Boolean);

  return (
    <details
      className="rounded-lg border border-[var(--jobs-hairline)] bg-panel2/30"
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[length:var(--fs-xs)] font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-1.5">
          <TagIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
          Lead details &amp; follow-up
        </span>
        <span className="truncate font-normal text-ink3">
          {summaryBits.length > 0 ? summaryBits.join(' · ') : 'Set type, priority, rate & reminder'}
        </span>
      </summary>
      <div className="grid gap-2.5 border-t border-[var(--jobs-hairline)] p-3 text-[length:var(--fs-xs)]">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Priority</span>
            <select
              name="priority"
              disabled={!canWrite}
              value={priority}
              onChange={(e) => setPriority(e.target.value as ApplicationPriority)}
              className={FIELD}
            >
              {PRIORITY_OPTIONS.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Job type</span>
            <select
              name="employmentType"
              disabled={!canWrite}
              value={employmentType}
              onChange={(e) => setEmploymentType(e.target.value)}
              className={FIELD}
            >
              {EMPLOYMENT_OPTIONS.map(([val, label]) => (
                <option key={val || 'none'} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Contract subtype</span>
            <select
              name="contractType"
              disabled={!canWrite}
              value={contractType}
              onChange={(e) => setContractType(e.target.value)}
              className={FIELD}
            >
              {CONTRACT_OPTIONS.map(([val, label]) => (
                <option key={val || 'none'} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Work mode</span>
            <select
              name="workMode"
              disabled={!canWrite}
              value={workMode}
              onChange={(e) => setWorkMode(e.target.value)}
              className={FIELD}
            >
              {WORK_MODE_OPTIONS.map(([val, label]) => (
                <option key={val || 'none'} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Rate / Comp min</span>
            <input
              name="compMin"
              type="number"
              min={0}
              disabled={!canWrite}
              value={compMin}
              onChange={(e) => setCompMin(e.target.value)}
              placeholder="e.g. 90 or 160000"
              className={cn(FIELD, 'tabular-nums')}
            />
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Rate / Comp max</span>
            <input
              name="compMax"
              type="number"
              min={0}
              disabled={!canWrite}
              value={compMax}
              onChange={(e) => setCompMax(e.target.value)}
              placeholder="e.g. 115 or 190000"
              className={cn(FIELD, 'tabular-nums')}
            />
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Unit</span>
            <select
              name="compUnit"
              disabled={!canWrite}
              value={compUnit}
              onChange={(e) => setCompUnit(e.target.value)}
              className={FIELD}
            >
              {COMP_UNIT_OPTIONS.map(([val, label]) => (
                <option key={val || 'none'} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Lead source</span>
            <select
              name="leadSource"
              disabled={!canWrite}
              value={leadSource}
              onChange={(e) => setLeadSource(e.target.value)}
              className={FIELD}
            >
              <option value="">Unspecified</option>
              {Object.entries(LEAD_SOURCE_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <div className="grid gap-1">
            <label
              htmlFor={`lead-fu-${app.id}`}
              className="flex items-center justify-between font-medium text-ink2"
            >
              <span className="inline-flex items-center gap-1">
                <CalendarClockIcon className="h-3 w-3 text-ink3" aria-hidden />
                Next follow-up
              </span>
              {canWrite ? (
                <span className="flex items-center gap-1">
                  <button
                    tabIndex={0}
                    type="button"
                    className="rounded px-1 text-[12px] font-medium text-ink3 hover:bg-panel2 hover:text-ink"
                    onClick={() => setNextFollowUp(localDayAfter(3))}
                  >
                    +3d
                  </button>
                  <button
                    tabIndex={0}
                    type="button"
                    className="rounded px-1 text-[12px] font-medium text-ink3 hover:bg-panel2 hover:text-ink"
                    onClick={() => setNextFollowUp(localDayAfter(7))}
                  >
                    +7d
                  </button>
                  {nextFollowUp ? (
                    <button
                      tabIndex={0}
                      type="button"
                      className="rounded px-1 text-[12px] font-medium text-ink3 hover:bg-panel2 hover:text-ink"
                      onClick={() => setNextFollowUp('')}
                    >
                      Clear
                    </button>
                  ) : null}
                </span>
              ) : null}
            </label>
            <input
              id={`lead-fu-${app.id}`}
              name="nextFollowUp"
              type="date"
              disabled={!canWrite}
              value={nextFollowUp}
              onChange={(e) => setNextFollowUp(e.target.value)}
              className={FIELD}
            />
          </div>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Next action</span>
            <input
              name="nextAction"
              type="text"
              disabled={!canWrite}
              value={nextAction}
              onChange={(e) => setNextAction(e.target.value)}
              placeholder="e.g. DM hiring manager with GitHub project"
              className={FIELD}
            />
          </label>
        </div>

        <label className="grid gap-1">
          <span className="font-medium text-ink2">Tags (comma separated)</span>
          <input
            name="tags"
            type="text"
            disabled={!canWrite}
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="e.g. fast-lane, staffing, referral-pending"
            className={FIELD}
          />
        </label>

        {canWrite ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="quiet"
                disabled={saving}
                onClick={() =>
                  void save({
                    snoozedUntil: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
                  })
                }
              >
                <BellRingIcon className="h-3 w-3" aria-hidden />
                Snooze 3d
              </Button>
              {app.snoozedUntil ? (
                <Button
                  type="button"
                  size="xs"
                  variant="quiet"
                  disabled={saving}
                  onClick={() => void save({ snoozedUntil: null })}
                >
                  Wake now
                </Button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {savedFlash ? (
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-good">
                  <CheckIcon className="h-3 w-3" aria-hidden />
                  Synced
                </span>
              ) : null}
              <Button
                type="button"
                size="xs"
                variant="primary"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden /> : null}
                Save lead details
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </details>
  );
}
