import { useEffect, useState } from 'react';
import { BellRing, CalendarClock, Check, Loader2, Tag } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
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
import { followUpInstant, localDay, localDayAfter } from '../followUpDay';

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
  onPatch: (patch: ApplicationPatch) => Promise<boolean>;
}) {
  const [priority, setPriority] = useState<ApplicationPriority>(app.priority ?? 'medium');
  const [employmentType, setEmploymentType] = useState(
    app.employmentType || app.job?.employmentType || '',
  );
  const [contractType, setContractType] = useState(app.contractType || app.job?.contractType || '');
  const [workMode, setWorkMode] = useState(app.workMode || app.job?.workMode || '');
  const [compMin, setCompMin] = useState(app.compMin != null ? String(app.compMin) : '');
  const [compMax, setCompMax] = useState(app.compMax != null ? String(app.compMax) : '');
  const [compCurrency, setCompCurrency] = useState(app.compCurrency || 'USD');
  const [compUnit, setCompUnit] = useState(app.compUnit || '');
  const [leadSource, setLeadSource] = useState(app.leadSource || '');
  const [tagsText, setTagsText] = useState((app.tags ?? []).join(', '));
  const [nextFollowUp, setNextFollowUp] = useState(localDay(app.nextFollowUpAt));
  const [nextAction, setNextAction] = useState(app.nextAction || '');
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [expanded, setExpanded] = useState(() =>
    Boolean(app.nextFollowUpAt || app.priority === 'high'),
  );

  useEffect(() => {
    setExpanded(Boolean(app.nextFollowUpAt || app.priority === 'high'));
    // Reopen state follows the application shown, not every save of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id]);

  useEffect(() => {
    setPriority(app.priority ?? 'medium');
    setEmploymentType(app.employmentType || app.job?.employmentType || '');
    setContractType(app.contractType || app.job?.contractType || '');
    setWorkMode(app.workMode || app.job?.workMode || '');
    setCompMin(app.compMin != null ? String(app.compMin) : '');
    setCompMax(app.compMax != null ? String(app.compMax) : '');
    setCompCurrency(app.compCurrency || 'USD');
    setCompUnit(app.compUnit || '');
    setLeadSource(app.leadSource || '');
    setTagsText((app.tags ?? []).join(', '));
    setNextFollowUp(localDay(app.nextFollowUpAt));
    setNextAction(app.nextAction || '');
    setSavedFlash(false);
  }, [app]);

  const parseNum = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const n = Math.round(Number(trimmed));
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const save = async (override?: ApplicationPatch) => {
    if (!canWrite || saving) return;
    setSaving(true);
    setSavedFlash(false);
    const parsedTags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const patch: ApplicationPatch = override ?? {
      priority,
      employmentType,
      contractType,
      workMode,
      compMin: parseNum(compMin),
      compMax: parseNum(compMax),
      compCurrency,
      compUnit,
      leadSource,
      tags: parsedTags,
      nextFollowUpAt: followUpInstant(nextFollowUp),
      nextAction: nextAction.trim(),
    };
    const ok = await onPatch(patch);
    setSaving(false);
    if (ok) {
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
          <Tag className="h-3.5 w-3.5 text-ink3" aria-hidden />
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
                <CalendarClock className="h-3 w-3 text-ink3" aria-hidden />
                Next follow-up
              </span>
              {canWrite ? (
                <span className="flex items-center gap-1">
                  <button
                    type="button"
                    className="rounded px-1 text-[11px] font-medium text-ink3 hover:bg-panel2 hover:text-ink"
                    onClick={() => setNextFollowUp(localDayAfter(3))}
                  >
                    +3d
                  </button>
                  <button
                    type="button"
                    className="rounded px-1 text-[11px] font-medium text-ink3 hover:bg-panel2 hover:text-ink"
                    onClick={() => setNextFollowUp(localDayAfter(7))}
                  >
                    +7d
                  </button>
                  {nextFollowUp ? (
                    <button
                      type="button"
                      className="rounded px-1 text-[11px] font-medium text-ink3 hover:bg-panel2 hover:text-ink"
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
                <BellRing className="h-3 w-3" aria-hidden />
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
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-good">
                  <Check className="h-3 w-3" aria-hidden />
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
                {saving ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
                Save lead details
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </details>
  );
}
