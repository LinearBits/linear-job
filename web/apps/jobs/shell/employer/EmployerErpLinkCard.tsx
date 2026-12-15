import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Building2, Check, RefreshCw } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { plural } from '@/lib/utils/plural';
import type { EmployerOrganization } from '@jobs/platform/api/employerApi';
import {
  deleteEmployerErpLink,
  getEmployerErpLink,
  putEmployerErpLink,
  syncEmployerErpLink,
  type EmployerErpLinkState,
  type ErpSyncReport,
} from '@jobs/platform/api/employerErpLinkApi';
import { EmployerPanel, InlineAlert, formatEmployerTimestamp, inputClass } from './employerUi';

/** Statuses that mean "no ERP link here": an older server, or no such route. */
const QUIET_STATUSES = new Set([403, 404, 405, 501]);

const ERP_UNAVAILABLE = 'The ERP is unavailable right now. Try again in a minute.';

type Action = 'link' | 'unlink' | 'sync' | '';

function choiceKey(tenantId: string, companyId: string): string {
  return `${tenantId}\u0000${companyId}`;
}

function sentence(message: string): string {
  const trimmed = message.trim();
  if (!trimmed) return trimmed;
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

function linkError(status: number, error: string): string {
  if (status === 503) return ERP_UNAVAILABLE;
  if (status === 409) return 'Turn on Applicant Tracking in that ERP workspace first.';
  if (status === 403) {
    return sentence(error) || 'You need to administer that ERP company to link it.';
  }
  return sentence(error) || 'The ERP link did not save.';
}

function syncError(status: number, error: string): string {
  if (status === 503) return ERP_UNAVAILABLE;
  if (status === 409) return 'Link an ERP workspace first.';
  return sentence(error) || 'The sync did not finish.';
}

function reportText(report: ErpSyncReport): string {
  const parts = [
    `${report.postings} ${plural(report.postings, 'role')}`,
    `${report.applications} ${plural(report.applications, 'applicant')}`,
  ];
  if (report.hired > 0) parts.push(`${report.hired} ${plural(report.hired, 'hire')} brought back`);
  return `Synced ${parts.join(', ')}.`;
}

/**
 * Settings → ERP workspace: links this hiring team to a Linear ERP company so
 * its roles and applicants mirror into that company's Applicant Tracking, and
 * hires made in the ERP come back. Not drawn where the ERP is not served.
 */
export function EmployerErpLinkCard({ organization }: { organization: EmployerOrganization }) {
  const selectId = useId();
  const hintId = useId();
  const [state, setState] = useState<EmployerErpLinkState | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState<Action>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [report, setReport] = useState<ErpSyncReport | null>(null);
  // Moving or removing a live link asks first; the first link does not.
  const [confirming, setConfirming] = useState<'link' | 'unlink' | null>(null);
  const confirmTitleId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);

  const role = organization.currentUserRole;
  const canSync = role === 'owner' || role === 'admin' || role === 'recruiter';

  const load = useCallback(async () => {
    setLoadError('');
    const res = await getEmployerErpLink(organization.id);
    if (!res.ok) {
      if (QUIET_STATUSES.has(res.status)) setHidden(true);
      else setLoadError(sentence(res.error) || 'The ERP link could not load.');
      return;
    }
    setHidden(false);
    setState(res.data);
    const link = res.data.link;
    const firstEnabled = res.data.companies.find((c) => c.recruitmentEnabled);
    setChoice(
      link
        ? choiceKey(link.tenantId, link.companyId)
        : firstEnabled
          ? choiceKey(firstEnabled.tenantId, firstEnabled.companyId)
          : '',
    );
  }, [organization.id]);

  useEffect(() => {
    setState(null);
    setReport(null);
    setError('');
    setNotice('');
    setConfirming(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  const companies = useMemo(() => state?.companies ?? [], [state]);
  const selected = companies.find((c) => choiceKey(c.tenantId, c.companyId) === choice) ?? null;
  const link = state?.link ?? null;
  const linkedKey = link ? choiceKey(link.tenantId, link.companyId) : '';

  if (hidden || (state && !state.available)) return null;

  const run = async (action: Exclude<Action, ''>) => {
    setBusy(action);
    setError('');
    setNotice('');
    try {
      if (action === 'link') {
        if (!selected) return;
        const res = await putEmployerErpLink(organization.id, {
          tenantId: selected.tenantId,
          companyId: selected.companyId,
        });
        if (!res.ok) {
          setError(linkError(res.status, res.error));
          return;
        }
        setState((current) =>
          current
            ? {
                ...current,
                link: {
                  ...res.data,
                  tenantName: res.data.tenantName || selected.tenantName,
                  companyName: res.data.companyName || selected.companyName,
                },
              }
            : current,
        );
        setReport(null);
        setNotice(
          `Linked to ${selected.tenantName} · ${selected.companyName}. Roles and applicants sync there now.`,
        );
      } else if (action === 'unlink') {
        const res = await deleteEmployerErpLink(organization.id);
        if (!res.ok) {
          setError(linkError(res.status, res.error));
          return;
        }
        setState((current) => (current ? { ...current, link: null } : current));
        const firstEnabled = companies.find((c) => c.recruitmentEnabled);
        setChoice(firstEnabled ? choiceKey(firstEnabled.tenantId, firstEnabled.companyId) : '');
        setReport(null);
        setNotice('Unlinked. Records already in the ERP stay there.');
      } else {
        const res = await syncEmployerErpLink(organization.id);
        if (!res.ok) {
          setError(syncError(res.status, res.error));
          return;
        }
        setReport(res.data);
        if (res.data.failed === 0) {
          setState((current) =>
            current?.link
              ? { ...current, link: { ...current.link, lastSyncedAt: new Date().toISOString() } }
              : current,
          );
        }
      }
    } finally {
      setBusy('');
    }
  };

  const disabledChoices = companies.some((c) => !c.recruitmentEnabled);

  return (
    <EmployerPanel
      title="ERP workspace"
      description="Mirror roles and applicants into a Linear ERP company."
    >
      <div className="grid gap-3 p-3">
        {!state ? (
          loadError ? (
            <InlineAlert
              action={
                <Button size="xs" variant="quiet" onClick={() => void load()}>
                  Retry
                </Button>
              }
            >
              {loadError}
            </InlineAlert>
          ) : (
            <div role="status" aria-label="Loading the ERP link" className="grid gap-2">
              <Skeleton className="h-9 rounded-theme" />
            </div>
          )
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-2" data-testid="erp-link-status">
              <Building2 className="mt-0.5 size-4 shrink-0 text-ink3" aria-hidden />
              {link ? (
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-ink">
                    Linked to {link.tenantName || 'an ERP workspace'}
                    {link.companyName ? ` · ${link.companyName}` : ''}
                  </p>
                  <p className="text-xs text-ink3">
                    {link.lastSyncedAt
                      ? `Last synced ${formatEmployerTimestamp(link.lastSyncedAt)}`
                      : 'Not synced yet'}
                  </p>
                </div>
              ) : (
                <p className="min-w-0 flex-1 text-xs text-ink3">
                  Not linked. Link a company to see this team&apos;s roles and applicants in its
                  Applicant Tracking.
                </p>
              )}
              {link && canSync ? (
                <Button
                  size="xs"
                  variant="ghost"
                  loading={busy === 'sync'}
                  disabled={busy !== '' && busy !== 'sync'}
                  onClick={() => void run('sync')}
                >
                  <RefreshCw className="size-3.5" aria-hidden />
                  Sync now
                </Button>
              ) : null}
            </div>

            {state.canManage ? (
              !state.emailVerified ? (
                <p className="text-xs text-ink3">
                  Verify your email address to link an ERP workspace you administer.
                </p>
              ) : companies.length === 0 ? (
                <p className="text-xs text-ink3">
                  You don&apos;t administer an ERP company yet. An ERP workspace admin can link one
                  here.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  <div className="grid gap-1">
                    <label htmlFor={selectId} className="text-xs font-medium text-ink2">
                      ERP company
                    </label>
                    <select
                      id={selectId}
                      className={inputClass}
                      value={choice}
                      disabled={busy !== ''}
                      aria-describedby={disabledChoices ? hintId : undefined}
                      onChange={(event) => {
                        setChoice(event.target.value);
                        setConfirming(null);
                      }}
                    >
                      {!choice ? <option value="">Choose a company…</option> : null}
                      {companies.map((c) => (
                        <option
                          key={choiceKey(c.tenantId, c.companyId)}
                          value={choiceKey(c.tenantId, c.companyId)}
                          disabled={!c.recruitmentEnabled}
                        >
                          {`${c.tenantName} · ${c.companyName}${
                            c.recruitmentEnabled ? '' : ' (Applicant Tracking off)'
                          }`}
                        </option>
                      ))}
                    </select>
                    {disabledChoices ? (
                      <p id={hintId} className="text-[length:var(--fs-xs)] text-ink3">
                        Turn on Applicant Tracking in that workspace to link a greyed-out company.
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      loading={busy === 'link'}
                      disabled={
                        !selected ||
                        !selected.recruitmentEnabled ||
                        choice === linkedKey ||
                        (busy !== '' && busy !== 'link')
                      }
                      onClick={() => (link ? setConfirming('link') : void run('link'))}
                    >
                      {link ? 'Change' : 'Link'}
                    </Button>
                    {link ? (
                      <Button
                        variant="danger"
                        loading={busy === 'unlink'}
                        disabled={busy !== '' && busy !== 'unlink'}
                        onClick={() => setConfirming('unlink')}
                      >
                        Unlink
                      </Button>
                    ) : null}
                  </div>
                </div>
              )
            ) : link ? null : (
              <p className="text-xs text-ink3">An owner or admin of this team can link one.</p>
            )}

            {confirming ? (
              <div
                role="alertdialog"
                aria-labelledby={confirmTitleId}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setConfirming(null);
                }}
                className="flex flex-wrap items-center gap-2 rounded-theme border border-warn/40 bg-panel px-3 py-2"
              >
                <p id={confirmTitleId} className="min-w-0 flex-1 basis-56 text-xs text-ink2">
                  {confirming === 'unlink'
                    ? 'Unlink this ERP workspace? Roles and applicants stop syncing; records already in the ERP stay there.'
                    : `Link ${selected?.tenantName} · ${selected?.companyName} instead? Roles and applicants sync there from now on; records already in ${link?.companyName || 'the current company'} stay there.`}
                </p>
                <Button
                  ref={confirmRef}
                  size="xs"
                  variant="danger"
                  onClick={() => {
                    setConfirming(null);
                    void run(confirming);
                  }}
                >
                  {confirming === 'unlink' ? 'Unlink workspace' : 'Change link'}
                </Button>
                <Button size="xs" variant="quiet" onClick={() => setConfirming(null)}>
                  Cancel
                </Button>
              </div>
            ) : null}
            {error ? <InlineAlert>{error}</InlineAlert> : null}
            {notice ? (
              <p role="status" className="flex items-center gap-2 text-xs text-good">
                <Check className="size-3.5" aria-hidden />
                {notice}
              </p>
            ) : null}
            {report ? (
              <p role="status" className="text-xs text-ink2" data-testid="erp-sync-report">
                {reportText(report)}
                {report.failed > 0 ? (
                  <span className="text-warn">
                    {' '}
                    {report.failed} {plural(report.failed, 'record')} did not sync; the next
                    automatic sync retries {report.failed === 1 ? 'it' : 'them'}.
                  </span>
                ) : null}
              </p>
            ) : null}
          </>
        )}
      </div>
    </EmployerPanel>
  );
}
