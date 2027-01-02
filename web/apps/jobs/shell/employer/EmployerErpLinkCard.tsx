import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRightIcon, Building2Icon, CheckIcon, RefreshCwIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import {
  DialogFooter,
  DialogHeader,
  DialogSection,
  SectionedDialog,
} from '@linearbits/design/ui/SectionedDialog';
import { Chip, Skeleton } from '@linearbits/design/components';
import { pagePath } from '@/lib/navigation/appRoute';
import { plural } from '@/lib/utils/plural';
import type { EmployerOrganization } from '@jobs/platform/api/employerApi';
import {
  deleteEmployerErpLink,
  getEmployerErpLink,
  putEmployerErpLink,
  retryEmployerErpSyncFailures,
  syncEmployerErpLink,
  type EmployerErpLinkState,
  type ErpSyncReport,
} from '@jobs/platform/api/employerErpLinkApi';
import {
  EmployerPanel,
  InlineAlert,
  employerErrorMessage,
  formatEmployerTimestamp,
  inputClass,
} from './employerUi';

/** Statuses that mean "no ERP link here": an older server, or no such route. */
const QUIET_STATUSES = new Set([403, 404, 405, 501]);

const ERP_UNAVAILABLE = 'The ERP is unavailable right now. Try again in a minute.';

type Action = 'link' | 'unlink' | 'sync' | '';

function choiceKey(tenantId: string, companyId: string): string {
  return `${tenantId}\u0000${companyId}`;
}

function sentence(message: string, fallback: string): string {
  const trimmed = employerErrorMessage(message, fallback);
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

function linkError(status: number, error: string): string {
  if (status === 503) return ERP_UNAVAILABLE;
  if (status === 409) return 'Turn on Applicant Tracking in that ERP workspace first.';
  if (status === 403) {
    return sentence(error, 'You need to administer that ERP company to link it.');
  }
  return sentence(error, 'Couldn’t update the ERP connection. Try again.');
}

function syncError(status: number, error: string): string {
  if (status === 503) return ERP_UNAVAILABLE;
  if (status === 409 && /in progress/i.test(error))
    return 'A sync is already in progress. Try again when it finishes.';
  if (status === 409)
    return 'The workspace link changed. Refresh this page to check the connection.';
  if (status === 429) return 'A sync just finished. Wait 15 seconds before trying again.';
  return sentence(error, 'Couldn’t sync with ERP. Try again.');
}

function reportText(report: ErpSyncReport): string {
  const parts = [
    `${report.postings} ${plural(report.postings, 'role')}`,
    `${report.applications} ${plural(report.applications, 'applicant')}`,
  ];
  if (report.hired > 0) parts.push(`${report.hired} ${plural(report.hired, 'hire')} brought back`);
  if ((report.skippedClosedHires ?? 0) > 0) {
    parts.push(
      `${report.skippedClosedHires} ${plural(report.skippedClosedHires ?? 0, 'closed hire')} kept as closed`,
    );
  }
  return `Synced ${parts.join(', ')}.`;
}

/**
 * Settings → ERP workspace: links this hiring team to a Linear ERP company so
 * its roles and applicants mirror into that company's Applicant Tracking, and
 * hires made in the ERP come back. Not drawn where the ERP is not served.
 */
export function EmployerErpLinkCard({ organization }: { organization: EmployerOrganization }) {
  return (
    <ErpConnection
      key={`${organization.id}:${organization.currentUserRole}`}
      organization={organization}
    />
  );
}

function ErpConnection({ organization }: { organization: EmployerOrganization }) {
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
  const confirmDescriptionId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const role = organization.currentUserRole;
  const canSync = role === 'owner' || role === 'admin' || role === 'recruiter';

  const load = useCallback(async () => {
    setLoadError('');
    const res = await getEmployerErpLink(organization.id);
    if (!res.ok) {
      if (QUIET_STATUSES.has(res.status)) setHidden(true);
      else setLoadError(sentence(res.error, 'Couldn’t load the ERP connection.'));
      return;
    }
    setHidden(false);
    setState(res.data);
    const link = res.data.link;
    const initial = res.data.companies.find((c) =>
      link ? c.tenantId === link.tenantId && c.companyId === link.companyId : c.recruitmentEnabled,
    );
    setChoice(initial ? choiceKey(initial.tenantId, initial.companyId) : '');
  }, [organization.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const companies = state?.companies ?? [];
  const selected = companies.find((c) => choiceKey(c.tenantId, c.companyId) === choice) ?? null;
  const link = state?.link ?? null;
  const linkedKey = link ? choiceKey(link.tenantId, link.companyId) : '';
  const linkedCompany =
    link && companies.find((c) => c.tenantId === link.tenantId && c.companyId === link.companyId);
  const trackingOff = linkedCompany?.recruitmentEnabled === false;
  const workspaceUrl =
    link && linkedCompany && state?.canManage && state.emailVerified
      ? `${pagePath('erp')}?${new URLSearchParams({ tenant: link.tenantId, company: link.companyId })}`
      : null;

  if (hidden || (state && !state.available)) return null;

  const run = async (action: Exclude<Action, ''>) => {
    if (busy) return;
    setBusy(action);
    setError('');
    setNotice('');
    setReport(null);
    try {
      if (action === 'link') {
        if (!selected?.recruitmentEnabled) return;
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
        setNotice(`Connected to ${selected.companyName}. The first sync will run automatically.`);
      } else if (action === 'unlink') {
        const res = await deleteEmployerErpLink(organization.id);
        if (!res.ok) {
          setError(linkError(res.status, res.error));
          return;
        }
        setState((current) => (current ? { ...current, link: null } : current));
        const firstEnabled = companies.find((c) => c.recruitmentEnabled);
        setChoice(firstEnabled ? choiceKey(firstEnabled.tenantId, firstEnabled.companyId) : '');
        setNotice('Unlinked. Records already in the ERP stay there.');
      } else {
        const res = await syncEmployerErpLink(organization.id);
        if (!res.ok) {
          setError(syncError(res.status, res.error));
          return;
        }
        setReport(res.data);
        if (res.data.failed === 0) {
          const refreshed = await getEmployerErpLink(organization.id);
          if (refreshed.ok) setState(refreshed.data);
        }
      }
    } finally {
      setBusy('');
    }
  };

  const disabledChoices = companies.some((c) => !c.recruitmentEnabled);
  const showWarning = trackingOff || Boolean(report?.failed);
  const needsRefresh = link
    ? !linkedCompany || trackingOff
    : !companies.some((c) => c.recruitmentEnabled);

  return (
    <EmployerPanel
      title="ERP workspace"
      action={
        state && (
          <Chip tone={showWarning ? 'warn' : link ? 'good' : 'muted'}>
            {showWarning ? 'Needs attention' : link ? 'Linked' : 'Not linked'}
          </Chip>
        )
      }
    >
      <div className="grid min-w-0 gap-3 p-3.5 text-xs text-ink2 [overflow-wrap:anywhere]">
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
            <div className="grid min-w-0 gap-2" data-testid="erp-link-status">
              {link ? (
                <div className="flex min-w-0 items-start gap-2">
                  <Building2Icon className="mt-0.5 size-4 shrink-0 text-ink3" aria-hidden />
                  <div className="grid min-w-0 gap-0.5">
                    <p className="text-[13px] font-medium text-ink">
                      Linked to {link.tenantName || 'an ERP workspace'}
                      {link.companyName ? ` · ${link.companyName}` : ''}
                    </p>
                    <p className="text-ink3">
                      {link.lastSyncedAt
                        ? `Last synced ${formatEmployerTimestamp(link.lastSyncedAt)}`
                        : 'Not synced yet'}
                    </p>
                  </div>
                </div>
              ) : null}
              {trackingOff ? (
                <InlineAlert tone="warn">
                  <span id={hintId}>
                    Turn on Applicant Tracking in your linked ERP workspace to sync applicants.
                  </span>
                </InlineAlert>
              ) : (
                <p className="leading-5">
                  {link
                    ? 'Jobs sends roles and applicants to Applicant Tracking.'
                    : 'Link a company to send roles and applicants to Applicant Tracking.'}{' '}
                  Hires in ERP update candidate stages here.
                </p>
              )}
              {link && (workspaceUrl || canSync) ? (
                <div className="flex flex-wrap gap-2">
                  {workspaceUrl ? (
                    <Button asChild variant="ghost" size="xs">
                      <a href={workspaceUrl} target="_blank" rel="noopener noreferrer">
                        Open ERP workspace
                        <ArrowUpRightIcon className="size-3.5" aria-hidden />
                      </a>
                    </Button>
                  ) : null}
                  {canSync ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      loading={busy === 'sync'}
                      disabled={busy !== '' && busy !== 'sync'}
                      onClick={() => void run('sync')}
                    >
                      <RefreshCwIcon className="size-3.5" aria-hidden />
                      Sync now
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
            {state.canManage ? (
              <div className="grid min-w-0 gap-2 border-t border-[var(--jobs-hairline)] pt-3">
                {!state.emailVerified ? (
                  <p>Verify your email address to link an ERP workspace you administer.</p>
                ) : companies.length === 0 ? (
                  <p>
                    No companies available. Check that your verified email has admin access in ERP.
                  </p>
                ) : (
                  <>
                    <label htmlFor={selectId} className="font-medium text-ink">
                      ERP company
                    </label>
                    <select
                      id={selectId}
                      className={inputClass}
                      value={selected ? choice : ''}
                      disabled={busy !== ''}
                      aria-describedby={disabledChoices ? hintId : undefined}
                      onChange={(event) => {
                        setChoice(event.target.value);
                        setError('');
                        setNotice('');
                      }}
                    >
                      {!selected ? <option value="">Choose a company…</option> : null}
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
                    {disabledChoices && !trackingOff ? (
                      <p id={hintId} className="text-ink3">
                        Turn on Applicant Tracking in that workspace to select a disabled company.
                      </p>
                    ) : null}
                  </>
                )}
                {link || state.emailVerified ? (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {state.emailVerified && needsRefresh ? (
                      <Button
                        size="xs"
                        variant="quiet"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          setState(null);
                          setReport(null);
                          setError('');
                          setNotice('');
                          void load();
                        }}
                      >
                        Refresh companies
                      </Button>
                    ) : null}
                    {link ? (
                      <Button
                        variant="quiet"
                        size="xs"
                        loading={busy === 'unlink'}
                        disabled={busy !== '' && busy !== 'unlink'}
                        onClick={(event) => {
                          triggerRef.current = event.currentTarget;
                          setConfirming('unlink');
                        }}
                      >
                        Unlink
                      </Button>
                    ) : null}
                    {state.emailVerified && companies.length > 0 ? (
                      <Button
                        variant="primary"
                        size="xs"
                        loading={busy === 'link'}
                        disabled={
                          !selected?.recruitmentEnabled ||
                          choice === linkedKey ||
                          (busy !== '' && busy !== 'link')
                        }
                        onClick={(event) => {
                          if (!link) return void run('link');
                          triggerRef.current = event.currentTarget;
                          setConfirming('link');
                        }}
                      >
                        {link ? 'Change' : 'Link'}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : link ? null : (
              <p className="text-ink3">Ask a team owner or admin to link a company.</p>
            )}

            {confirming ? (
              <SectionedDialog
                open
                size="small"
                role="alertdialog"
                labelledBy={confirmTitleId}
                describedBy={confirmDescriptionId}
                restoreFocusTo={triggerRef}
                onClose={() => setConfirming(null)}
              >
                <DialogHeader
                  id={confirmTitleId}
                  title={
                    confirming === 'unlink'
                      ? 'Unlink this ERP workspace?'
                      : `Link ${selected?.tenantName} · ${selected?.companyName} instead?`
                  }
                  className="[overflow-wrap:anywhere]"
                />
                <DialogSection
                  id={confirmDescriptionId}
                  className="text-sm text-ink2 [overflow-wrap:anywhere]"
                >
                  {confirming === 'unlink'
                    ? 'Roles and applicants will stop syncing. Records already in ERP stay there.'
                    : `Future updates will go to ${selected?.companyName}. Records already in ${link?.companyName || 'the current company'} stay there.`}
                </DialogSection>
                <DialogFooter>
                  <Button size="sm" variant="quiet" onClick={() => setConfirming(null)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setConfirming(null);
                      void run(confirming);
                    }}
                  >
                    {confirming === 'unlink' ? 'Unlink workspace' : 'Change link'}
                  </Button>
                </DialogFooter>
              </SectionedDialog>
            ) : null}
            {error ? <InlineAlert>{error}</InlineAlert> : null}
            {notice ? (
              <p role="status" className="flex items-center gap-2 text-xs text-good">
                <CheckIcon className="size-3.5" aria-hidden />
                {notice}
              </p>
            ) : null}
            {report ? (
              <p role="status" className="text-xs text-ink2" data-testid="erp-sync-report">
                {reportText(report)}
                {report.morePending ? ' More records remain for the next batch.' : ''}
                {report.failed > 0 ? (
                  <span className="text-warn">
                    {' '}
                    {report.failed} {plural(report.failed, 'record')} did not sync. The next
                    automatic sync retries {report.failed === 1 ? 'it' : 'them'}.
                    {report.lastErrorSummary ? ` (${report.lastErrorSummary})` : ''}
                  </span>
                ) : null}
              </p>
            ) : null}
            {link && (state.openFailures ?? 0) > 0 ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-ink"
              >
                <span>
                  {state.openFailures} {plural(state.openFailures ?? 0, 'record')} waiting to retry
                  (other records continue syncing normally).
                </span>
                {canSync ? (
                  <Button
                    size="xs"
                    variant="quiet"
                    loading={busy === 'sync'}
                    disabled={busy !== '' && busy !== 'sync'}
                    onClick={() => {
                      if (busy) return;
                      setBusy('sync');
                      setError('');
                      void retryEmployerErpSyncFailures(organization.id).then((res) => {
                        setBusy('');
                        if (!res.ok) {
                          setError(syncError(res.status, res.error));
                          return;
                        }
                        setReport(res.data);
                        void load();
                      });
                    }}
                  >
                    Retry failed rows
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </EmployerPanel>
  );
}
