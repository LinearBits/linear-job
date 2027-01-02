import { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeCheckIcon, ExternalLinkIcon, ShieldXIcon } from 'lucide-react';
import { cn } from '@linearbits/shared/ui/cn';
import {
  useLatestRequest,
  AdminTable,
  type AdminColumn,
  consoleChrome,
  btnCls,
  ErrorRetry,
  ConfirmDialog,
  useToast,
} from './host';
import {
  decideEmployerVerification,
  listPendingEmployers,
  type PendingEmployer,
} from './jobsAdminApi';
import { FOOTER_CLASS, When } from './jobsUi';
import { countLabel } from '@/lib/utils/plural';

type Decision = { org: PendingEmployer; approved: boolean };

/**
 * Employers whose company domain could not be verified by email and who asked
 * for a manual check. Approving marks the organization verified for the domain
 * it claimed and puts its published postings on the board; rejecting keeps
 * them off. The employer service records the decision in its own audit trail.
 */
export function JobsEmployersPanel({
  reload,
  onChanged,
}: {
  reload: number;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const request = useLatestRequest();
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{ rows: PendingEmployer[]; loading: boolean; error: string }>({
    rows: [],
    loading: true,
    error: '',
  });
  const [decision, setDecision] = useState<Decision | null>(null);

  useEffect(() => {
    const id = request.begin();
    setState((current) => ({ ...current, loading: true }));
    void listPendingEmployers().then((res) => {
      if (!request.isLatest(id)) return;
      setState((current) =>
        res.ok
          ? { rows: res.data, loading: false, error: '' }
          : { ...current, loading: false, error: res.error },
      );
    });
  }, [nonce, reload, request]);

  const decide = useCallback(
    async ({ org, approved }: Decision) => {
      const res = await decideEmployerVerification(org.organizationId, approved);
      if (!res.ok) throw new Error(res.error);
      setState((current) => ({
        ...current,
        rows: current.rows.filter((row) => row.organizationId !== org.organizationId),
      }));
      toast(approved ? `${org.name} is verified` : `${org.name}’s request was rejected`, 'good');
      onChanged();
    },
    [onChanged, toast],
  );

  const columns = useMemo<AdminColumn<PendingEmployer>[]>(
    () => [
      {
        id: 'name',
        header: 'Organization',
        sortValue: (row) => row.name,
        cell: (row) => <span className="font-semibold text-ink">{row.name}</span>,
      },
      {
        id: 'domain',
        header: 'Claimed domain',
        sortValue: (row) => row.claimedDomain,
        cell: (row) =>
          row.claimedDomain ? (
            <a
              href={`https://${row.claimedDomain}`}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => event.stopPropagation()}
              className="inline-flex items-center gap-1 font-mono text-[12px] text-accent hover:underline"
            >
              {row.claimedDomain}
              <ExternalLinkIcon className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : (
            <span className="text-ink3">None claimed</span>
          ),
      },
      {
        id: 'requested',
        header: 'Waiting since',
        sortValue: (row) => row.updatedAt,
        cell: (row) => <When iso={row.updatedAt} />,
      },
      {
        id: 'actions',
        header: <span className="sr-only">Actions</span>,
        detail: false,
        cell: (row) => (
          <span className="flex justify-end gap-1">
            <button
              tabIndex={0}
              type="button"
              className={btnCls}
              onClick={(event) => {
                event.stopPropagation();
                setDecision({ org: row, approved: true });
              }}
            >
              <BadgeCheckIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Approve
              <span className="sr-only"> {row.name}</span>
            </button>
            <button
              tabIndex={0}
              type="button"
              className={cn(btnCls, 'hover:text-bad')}
              onClick={(event) => {
                event.stopPropagation();
                setDecision({ org: row, approved: false });
              }}
            >
              <ShieldXIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Reject
              <span className="sr-only"> {row.name}</span>
            </button>
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="shrink-0 border-b border-[color:color-mix(in_srgb,var(--border)_60%,transparent)] px-3 py-1.5 text-[12px] leading-4 text-ink3">
        Employers who could not verify their company domain by email and asked for a manual check.
        Confirm the domain belongs to the organization (its website, a public listing, the
        requester’s role) before approving.
      </p>
      {state.error ? (
        <div className="shrink-0 px-3 pt-2">
          <ErrorRetry
            message={state.error}
            onRetry={() => setNonce((n) => n + 1)}
            layout="banner"
          />
        </div>
      ) : null}
      {state.error && state.rows.length === 0 ? null : (
        <AdminTable
          label="Employers waiting for verification"
          rows={state.rows}
          columns={columns}
          rowKey={(row) => row.organizationId}
          loading={state.loading}
          defaultSort={{ id: 'requested', direction: 'asc' }}
          minWidth="34rem"
          empty={
            <div className={consoleChrome.empty}>No employer is waiting for verification.</div>
          }
        />
      )}
      <div className={FOOTER_CLASS}>
        <span>{countLabel(state.rows.length, 'request')} waiting, oldest first</span>
      </div>
      <ConfirmDialog
        open={decision !== null}
        onClose={() => setDecision(null)}
        title={
          decision?.approved
            ? `Verify ${decision.org.name}?`
            : `Reject ${decision?.org.name ?? 'this'} request?`
        }
        description={
          decision
            ? decision.approved
              ? `Marks ${decision.org.name} verified for ${decision.org.claimedDomain || 'its claimed domain'}. Its published postings go live on the Jobs board and candidates can message it.`
              : `${decision.org.name} is marked rejected and leaves this queue. Its published postings stay off the Jobs board.`
            : ''
        }
        confirmLabel={decision?.approved ? 'Verify employer' : 'Reject request'}
        destructive={decision?.approved === false}
        onConfirm={async () => {
          if (decision) await decide(decision);
        }}
      />
    </div>
  );
}
