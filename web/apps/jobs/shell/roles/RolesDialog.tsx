import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LayersIcon, Loader2Icon, PauseIcon, PlayIcon, Trash2Icon } from 'lucide-react';
import {
  MultiPillChoiceGroup,
  QuickFillChips,
  SyntaxClauseChip,
} from '@linearbits/design/ui/DialogStudio';
import { PipelineDialog, PipelineDialogCancel } from '@jobs/shell/pipeline/PipelineDialog';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { contractTypeLabel, employmentTypeLabel } from '@jobs/shell/jobs/data/jobLabels';
import { getActiveRole, requestActiveRole, setActiveRole } from './activeRole';
import {
  createRole,
  deleteRole,
  listRoles,
  ROLE_COPY_PARTS,
  updateRole,
  type SearchRole,
} from './rolesApi';

const INPUT =
  'h-9 w-full min-w-0 rounded-lg border border-border-control bg-field px-3 text-[length:var(--fs-xs)] text-foreground';
const LABEL = 'text-[length:var(--fs-2xs)] font-medium text-ink2';

const ROLE_TRACK_PRESETS = [
  {
    id: 'full-time',
    label: 'Full-Time Core',
    hint: 'Salaried full-time track',
    name: 'Full-Time Core',
    jobTypes: ['full_time'],
    contractTypes: [] as string[],
    minHourlyRate: null as number | null,
  },
  {
    id: 'contract',
    label: 'Contract (W2 / C2C / 1099)',
    hint: 'Fast-moving contract & corp-to-corp roles',
    name: 'Contract Track',
    jobTypes: ['contract', 'temporary'],
    contractTypes: ['w2', 'c2c', '1099', 'contract_to_hire'],
    minHourlyRate: 75 as number | null,
  },
  {
    id: 'part-time',
    label: 'Part-Time / Fractional',
    hint: 'Flexible part-time, freelance & fractional gigs',
    name: 'Part-Time & Fractional',
    jobTypes: ['part_time', 'contract'],
    contractTypes: ['fractional', 'freelance'],
    minHourlyRate: 65 as number | null,
  },
] as const;

const mainRole = (roles: SearchRole[]) => roles.find((role) => role.isDefault)?.id ?? '';

/**
 * Manage role searches: add one (copying parts of another), rename, pause,
 * pick its résumé, or remove it. The main search always stays.
 */
export function RolesDialog({
  onClose,
  startAdding = false,
}: {
  onClose: () => void;
  startAdding?: boolean;
}) {
  const [roles, setRoles] = useState<SearchRole[] | null>(null);
  const [limit, setLimit] = useState(5);
  const [resumes, setResumes] = useState<ResumeSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(startAdding);
  const [name, setName] = useState('');
  const [titles, setTitles] = useState('');
  const [jobTypes, setJobTypes] = useState<string[]>([]);
  const [contractTypes, setContractTypes] = useState<string[]>([]);
  const [minHourlyRate, setMinHourlyRate] = useState('');
  const [resumeId, setResumeId] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [copy, setCopy] = useState<string[]>(['places', 'pay', 'types']);
  // Removing a role is a two-step: the trash button asks, the second click removes.
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const lastConfirm = useRef<string | null>(null);
  // The trash button swaps for Remove/Keep: move focus to Keep, and back to the trash on Keep.
  useEffect(() => {
    if (confirmingRemove) keepRef.current?.focus();
    else if (lastConfirm.current) {
      listRef.current
        ?.querySelector<HTMLButtonElement>(`[data-remove-role="${lastConfirm.current}"]`)
        ?.focus();
    }
    lastConfirm.current = confirmingRemove;
  }, [confirmingRemove]);

  const reload = () =>
    listRoles()
      .then((res) => {
        setRoles(res.roles);
        setLimit(res.limit);
        setCopyFrom((prev) => prev || mainRole(res.roles));
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Could not load your roles'),
      );

  useEffect(() => {
    void reload();
    void listResumesResult().then((res) => res.ok && setResumes(res.data));
  }, []);

  /** Runs one change and reloads; false (with the reason shown) when it failed. */
  const run = async (key: string, fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await reload();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const mainRoleId = mainRole(roles ?? []);

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    void run('add', async () => {
      const parsedHourly = minHourlyRate.trim() ? Number(minHourlyRate.trim()) : null;
      const role = await createRole({
        name: name.trim(),
        titles: titles
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        ...(jobTypes.length > 0 ? { jobTypes } : {}),
        ...(contractTypes.length > 0 ? { contractTypes } : {}),
        ...(parsedHourly && Number.isFinite(parsedHourly) && parsedHourly > 0
          ? { minHourlyRate: Math.round(parsedHourly) }
          : {}),
        ...(resumeId ? { resumeId } : {}),
        ...(copyFrom ? { copyFrom, copy } : {}),
      });
      // Unsaved edits to the current role ask first, on the page behind this dialog.
      if (!requestActiveRole({ id: role.id, name: role.name })) onClose();
      closeForm();
    });
  };

  const closeForm = () => {
    setAdding(false);
    setName('');
    setTitles('');
    setJobTypes([]);
    setContractTypes([]);
    setMinHourlyRate('');
    setResumeId('');
    setCopyFrom(mainRoleId);
  };

  const full = roles !== null && roles.length >= limit;

  return (
    <PipelineDialog
      title="Role searches"
      description="Search for several kinds of role at once. AI Apply’s daily limit is shared."
      icon={LayersIcon}
      hue="indigo"
      loading={busy !== null || roles === null}
      onClose={onClose}
      dirty={
        adding &&
        (copyFrom !== mainRoleId ||
          [name.trim(), titles.trim(), minHourlyRate, resumeId].some(Boolean) ||
          jobTypes.length + contractTypes.length > 0)
      }
      discardBody="The new role search has not been added."
      busy={busy === 'add'}
      className="max-w-xl"
    >
      <div className="jobs-dialog__body grid gap-3">
        {roles === null && !error ? (
          <p role="status" className="flex items-center gap-2 text-[length:var(--fs-xs)] text-ink3">
            <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            Loading your roles…
          </p>
        ) : null}
        {roles ? (
          <ul
            ref={listRef}
            aria-label="Your role searches"
            className="divide-y divide-border-muted rounded-lg border border-border-default bg-surface-100"
          >
            {roles.map((role) => (
              <li key={role.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <input
                    aria-label={`Name of ${role.name}`}
                    defaultValue={role.name}
                    maxLength={60}
                    className="w-full min-w-0 bg-transparent text-[length:var(--fs-sm)] font-semibold text-ink outline-none focus:underline"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                      } else if (e.key === 'Escape' && e.currentTarget.value !== role.name) {
                        // Undo the edit without closing the dialog.
                        e.preventDefault();
                        e.stopPropagation();
                        e.currentTarget.value = role.name;
                      }
                    }}
                    onBlur={(e) => {
                      const input = e.currentTarget;
                      const next = input.value.trim();
                      // A cleared name is not a rename: put the saved one back.
                      if (!next) input.value = role.name;
                      if (next && next !== role.name)
                        void run(`rename-${role.id}`, async () => {
                          const saved = await updateRole(role.id, { name: next });
                          if (getActiveRole()?.id === role.id)
                            setActiveRole({ id: saved.id, name: saved.name });
                        }).then((ok) => {
                          // A rejected rename (taken, too long) shows the name that stands.
                          if (!ok) input.value = role.name;
                        });
                    }}
                  />
                  <span className="block text-[length:var(--fs-2xs)] text-ink3">
                    {role.isDefault && role.name.trim().toLowerCase() !== 'main search'
                      ? 'Main search · '
                      : ''}
                    {role.targeting.titles.length
                      ? role.targeting.titles.join(', ')
                      : 'No titles yet'}{' '}
                    · {role.applicationCount} tracked{role.paused ? ' · Paused' : ''}
                  </span>
                </span>
                <select
                  aria-label={`Résumé for ${role.name}`}
                  title="Résumé this role applies with"
                  className="h-8 max-w-40 rounded-lg border border-edge bg-panel px-2 text-[length:var(--fs-2xs)] text-ink"
                  value={role.resumeId ?? ''}
                  onChange={(e) =>
                    void run(`resume-${role.id}`, () =>
                      updateRole(role.id, { resumeId: e.target.value }),
                    )
                  }
                >
                  <option value="">Newest résumé</option>
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title || 'Untitled résumé'}
                    </option>
                  ))}
                </select>
                <button
                  tabIndex={0}
                  type="button"
                  className="jobs-btn-soft"
                  aria-label={role.paused ? `Resume ${role.name}` : `Pause ${role.name}`}
                  aria-pressed={role.paused}
                  data-icon-only=""
                  title={role.paused ? 'Paused: click to resume' : 'Pause this role search'}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(`pause-${role.id}`, () =>
                      updateRole(role.id, { paused: !role.paused }),
                    )
                  }
                >
                  {role.paused ? (
                    <PlayIcon className="size-3.5" aria-hidden />
                  ) : (
                    <PauseIcon className="size-3.5" aria-hidden />
                  )}
                </button>
                {role.isDefault ? null : confirmingRemove === role.id ? (
                  <span
                    className="flex items-center gap-1"
                    role="group"
                    aria-label={`Remove ${role.name}?`}
                  >
                    <button
                      tabIndex={0}
                      type="button"
                      className="jobs-btn-soft text-bad"
                      disabled={busy !== null}
                      onClick={() =>
                        void run(`delete-${role.id}`, async () => {
                          await deleteRole(role.id);
                          setConfirmingRemove(null);
                          if (getActiveRole()?.id === role.id) setActiveRole(null);
                        })
                      }
                    >
                      Remove
                    </button>
                    <button
                      tabIndex={0}
                      ref={keepRef}
                      type="button"
                      className="jobs-btn-soft"
                      onClick={() => setConfirmingRemove(null)}
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    tabIndex={0}
                    type="button"
                    className="jobs-btn-soft text-bad"
                    data-icon-only=""
                    aria-label={`Remove ${role.name}`}
                    data-remove-role={role.id}
                    title="Remove this role search"
                    disabled={busy !== null}
                    onClick={() => setConfirmingRemove(role.id)}
                  >
                    <Trash2Icon className="size-3.5" aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : null}

        {adding ? (
          <form
            onSubmit={add}
            aria-label="New role search"
            className="grid gap-2.5 rounded-lg border border-[var(--jobs-hairline)] p-3"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={LABEL}>Quick presets:</span>
              {ROLE_TRACK_PRESETS.map((preset) => (
                <button
                  tabIndex={0}
                  key={preset.id}
                  type="button"
                  title={preset.hint}
                  className="jobs-btn-soft !h-7 !px-2 text-[length:var(--fs-2xs)]"
                  onClick={() => {
                    setName(preset.name);
                    setJobTypes([...preset.jobTypes]);
                    setContractTypes([...preset.contractTypes]);
                    setMinHourlyRate(
                      preset.minHourlyRate != null ? String(preset.minHourlyRate) : '',
                    );
                    setCopy((prev) => prev.filter((p) => p !== 'types'));
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {jobTypes.length + contractTypes.length > 0 ? (
              <p className="flex flex-wrap items-center gap-1.5 text-[length:var(--fs-2xs)] text-ink3">
                <span className={LABEL}>Job types:</span>
                {[
                  ...jobTypes.map(employmentTypeLabel),
                  ...contractTypes.map(contractTypeLabel),
                ].join(' · ')}
                <button
                  tabIndex={0}
                  type="button"
                  className="font-medium text-accent hover:underline"
                  onClick={() => {
                    setJobTypes([]);
                    setContractTypes([]);
                    setMinHourlyRate('');
                    setCopy((prev) => (prev.includes('types') ? prev : [...prev, 'types']));
                  }}
                >
                  Clear
                </button>
              </p>
            ) : null}
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="grid gap-1">
                <span className={LABEL}>Role name</span>
                <input
                  className={INPUT}
                  required
                  maxLength={60}
                  placeholder="e.g. Data engineer"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="grid gap-1">
                <span className={LABEL}>Target titles (comma separated)</span>
                <input
                  className={INPUT}
                  placeholder="e.g. Data Engineer, Analytics Engineer"
                  value={titles}
                  onChange={(e) => setTitles(e.target.value)}
                />
              </label>
              <label className="grid gap-1">
                <span className={LABEL}>Résumé</span>
                <select
                  className={INPUT}
                  value={resumeId}
                  onChange={(e) => setResumeId(e.target.value)}
                >
                  <option value="">Newest résumé</option>
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title || 'Untitled résumé'}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                <span className={LABEL}>Copy from</span>
                <select
                  className={INPUT}
                  value={copyFrom}
                  onChange={(e) => setCopyFrom(e.target.value)}
                >
                  <option value="">Start empty</option>
                  {(roles ?? []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid gap-1 sm:col-span-2">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="roles-min-hourly" className={LABEL}>
                    Minimum hourly rate (optional, $/hr)
                  </label>
                  <SyntaxClauseChip>$/hr</SyntaxClauseChip>
                </div>
                <input
                  id="roles-min-hourly"
                  type="number"
                  min={0}
                  step="any"
                  className={INPUT}
                  placeholder="e.g. 75 (leave blank for salaried-only roles)"
                  value={minHourlyRate}
                  onChange={(e) => setMinHourlyRate(e.target.value)}
                />
                <QuickFillChips
                  label="Hourly rate presets"
                  activeValue={minHourlyRate}
                  onPick={setMinHourlyRate}
                  options={[
                    { label: '$65', value: '65' },
                    { label: '$75', value: '75' },
                    { label: '$95', value: '95' },
                    { label: '$120', value: '120' },
                    { label: 'Any', value: '' },
                  ]}
                />
              </div>
            </div>
            {copyFrom ? (
              <div className="grid gap-1.5">
                <span className={LABEL}>What to copy</span>
                <MultiPillChoiceGroup
                  aria-label="What to copy"
                  values={copy}
                  onChange={setCopy}
                  options={ROLE_COPY_PARTS.map((part) => ({
                    value: part.id,
                    label: part.label,
                  }))}
                />
              </div>
            ) : null}
            <p className="text-[length:var(--fs-2xs)] text-ink3">
              Set the rest under AI Apply › Settings once this role is picked.
            </p>
            <div className="flex justify-end gap-2">
              <PipelineDialogCancel onCancel={closeForm} />
              <button
                tabIndex={0}
                type="submit"
                className="jobs-btn-hue"
                disabled={busy !== null || !name.trim()}
              >
                {busy === 'add' ? (
                  <Loader2Icon
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                ) : null}
                Add role
              </button>
            </div>
          </form>
        ) : null}
        {error ? (
          <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
            {error}
          </p>
        ) : null}
      </div>
      {adding ? null : (
        <div className="jobs-dialog__foot !justify-between">
          <span className="text-[length:var(--fs-2xs)] tabular-nums text-ink3">
            {roles ? `${roles.length} of ${limit} roles` : ''}
          </span>
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-hue"
            disabled={full || roles === null}
            title={full ? `You can run up to ${limit} role searches` : undefined}
            onClick={() => setAdding(true)}
          >
            Add a role search
          </button>
        </div>
      )}
    </PipelineDialog>
  );
}
