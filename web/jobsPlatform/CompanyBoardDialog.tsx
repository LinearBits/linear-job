import { useEffect, useRef, useState } from 'react';
import { Building2, Loader2, SearchCheck } from 'lucide-react';
import { Dialog, btnCls, Field, inputCls, primaryBtnCls, useToast } from './host';
import {
  addCompanyBoard,
  discoverCompanySource,
  updateCompanyBoard,
  type CompanyBoard,
  type CompanyBoardInput,
  type CompanyDiscoveryResponse,
} from './jobsAdminApi';
import {
  ATS_PROVIDER_INFO,
  ATS_PROVIDERS,
  isAtsProvider,
  sourceLabel,
  type AtsProvider,
} from './jobsVocabulary';

/** The server's rule for a public board identifier. */
const BOARD_TOKEN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]|\.[A-Za-z0-9_-]){0,127}$/;
/** Providers whose token is a host label ({token}.breezy.hr): no dots. */
const HOST_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const HOST_TOKEN_PROVIDERS: ReadonlySet<string> = new Set([
  'recruitee',
  'breezy',
  'personio',
  'bamboohr',
  'pinpoint',
  'teamtailor',
  'jazzhr',
  'jobvite',
]);
/** Mirrors `workdayBoardTokenRe` in `backend/jobs/ingest/ats_more.go`. */
const WORKDAY_TOKEN_RE = /^[a-z0-9][a-z0-9-]{0,62}\.wd\d{1,3}\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
/** Mirror `backend/jobs/ingest/ats_enterprise.go`: the token's shape, then the host rule. */
const EIGHTFOLD_TOKEN_RE =
  /^([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,5})\/[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4}$/;
const EIGHTFOLD_CAREER_HOSTS: ReadonlySet<string> = new Set([
  'apply.careers.microsoft.com',
  'explore.jobs.netflix.net',
]);
/** Mirrors `validSuccessFactorsToken` in `backend/jobs/ingest/ats_successfactors.go`. */
const SUCCESSFACTORS_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?){1,6}$/;
const RESERVED_HOST_SUFFIX_RE = /\.(?:local|localhost|internal|lan|home\.arpa|corp|intranet)$/;

function validSuccessFactorsHost(token: string): boolean {
  return (
    SUCCESSFACTORS_HOST_RE.test(token) &&
    /\.[a-z]{2,63}$/.test(token) &&
    !RESERVED_HOST_SUFFIX_RE.test(token)
  );
}
const ORACLE_HCM_TOKEN_RE =
  /^[a-z0-9-]{1,63}\.fa(?:\.[a-z0-9-]{1,30})?\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function validEightfoldToken(token: string): boolean {
  const host = EIGHTFOLD_TOKEN_RE.exec(token)?.[1];
  if (!host) return false;
  return EIGHTFOLD_CAREER_HOSTS.has(host) || /^[a-z0-9-]+\.eightfold\.ai$/.test(host);
}

export function boardInputError(input: CompanyBoardInput): string {
  const careersUrl = input.careersUrl.trim();
  if (careersUrl) {
    return /^https?:\/\/\S+$/i.test(careersUrl)
      ? ''
      : 'Enter the full careers page URL (https://…)';
  }
  if (!input.name.trim()) return 'Enter the company name, or paste a careers page URL';
  if (!input.atsProvider) return 'Choose the applicant tracking system';
  if (input.atsProvider === 'workday') {
    return WORKDAY_TOKEN_RE.test(input.boardToken.trim())
      ? ''
      : 'Enter the Workday site as tenant.wdN/site, e.g. nvidia.wd5/NVIDIAExternalCareerSite';
  }
  if (input.atsProvider === 'eightfold') {
    return validEightfoldToken(input.boardToken.trim())
      ? ''
      : 'Enter the Eightfold search as host/domain, e.g. qualcomm.eightfold.ai/qualcomm.com';
  }
  if (input.atsProvider === 'oraclehcm') {
    return ORACLE_HCM_TOKEN_RE.test(input.boardToken.trim())
      ? ''
      : 'Enter the Oracle site as pod.fa.region/site, e.g. eeho.fa.us2/CX_45001';
  }
  if (input.atsProvider === 'successfactors') {
    return validSuccessFactorsHost(input.boardToken.trim())
      ? ''
      : 'Enter the career site host, e.g. jobs.teradyne.com';
  }
  if (input.atsProvider === 'amazon') {
    return input.boardToken.trim() === 'amazon' ? '' : 'The Amazon board identifier is amazon';
  }
  if (input.atsProvider === 'atlassian') {
    return input.boardToken.trim() === 'atlassian'
      ? ''
      : 'The Atlassian board identifier is atlassian';
  }
  if (input.atsProvider === 'oorwin') {
    return HOST_TOKEN_RE.test(input.boardToken) &&
      !['www', 'app', 'api', 'jobs', 'careers'].includes(input.boardToken.toLowerCase())
      ? ''
      : 'Enter the employer’s Oorwin tenant';
  }
  if (input.atsProvider === 'bullhorn') {
    try {
      const u = new URL(input.boardToken);
      if (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        !u.port &&
        !u.search &&
        !u.hash &&
        u.pathname.replace(/\/$/, '').endsWith('/bullhorn-oscp')
      )
        return '';
    } catch {
      return 'Enter a public https:// portal URL ending in /bullhorn-oscp/';
    }
    return 'Enter a public https:// portal URL ending in /bullhorn-oscp/';
  }
  if (input.atsProvider === 'career_jsonld' || input.atsProvider === 'phenom') {
    try {
      const u = new URL(input.boardToken.trim());
      if (u.protocol === 'https:' || u.protocol === 'http:') return '';
    } catch {
      // also allow host-like tokens on phenom
      if (
        input.atsProvider === 'phenom' &&
        /^[a-z0-9][a-z0-9.-]{1,120}$/i.test(input.boardToken.trim())
      ) {
        return '';
      }
    }
    return 'Enter a valid public https:// careers URL';
  }
  if (input.atsProvider === 'taleo') {
    const tok = input.boardToken.trim();
    if (/^[a-z0-9-]+\.taleo\.net\/[A-Za-z0-9_-]{1,64}$/i.test(tok) || HOST_TOKEN_RE.test(tok)) {
      return '';
    }
    return 'Enter host/section (e.g. acme.taleo.net/ex) or board slug';
  }
  if (input.atsProvider === 'comeet') {
    const parts = input.boardToken.trim().split('/');
    const [first, second] = parts;
    if (
      parts.length === 2 &&
      first &&
      second &&
      BOARD_TOKEN_RE.test(first) &&
      BOARD_TOKEN_RE.test(second)
    ) {
      return '';
    }
    if (parts.length === 1 && first && BOARD_TOKEN_RE.test(first)) return '';
    return 'Enter Comeet identifier as uid/slug';
  }
  const tokenRe = HOST_TOKEN_PROVIDERS.has(input.atsProvider) ? HOST_TOKEN_RE : BOARD_TOKEN_RE;
  if (!tokenRe.test(input.boardToken.trim())) {
    return 'Enter the board identifier: letters, digits, dashes, underscores or inner dots';
  }
  return '';
}

/**
 * Why a board cannot be edited here, or '' when it can. A feed re-upserts its
 * boards' names on every sweep, and a board on a source the editor has no
 * provider for would be saved under a stand-in ATS (and refused).
 */
function readOnlyReason(board: CompanyBoard | null): string {
  if (!board) return '';
  if (board.autoCreated) {
    return `The ${sourceLabel(board.atsProvider)} feed owns this board’s name and details; they refresh on every sweep.`;
  }
  if (board.atsProvider === 'manual') {
    return 'Employer postings own this board: its name and details come from the employer’s organization.';
  }
  if (!isAtsProvider(board.atsProvider)) {
    return `${sourceLabel(board.atsProvider)} is not an applicant tracking system this editor supports, so the board can’t be changed here.`;
  }
  return '';
}

/**
 * Adds a curated board, or edits one in place (name, provider, identifier)
 * without touching its slug or whether it polls. Feed and employer boards
 * open read-only.
 */
export function CompanyBoardDialog({
  open,
  board,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** The board being edited; null adds a new one. */
  board: CompanyBoard | null;
  onClose: () => void;
  onSaved: (board: CompanyBoard) => void;
}) {
  const { toast } = useToast();
  const [input, setInput] = useState<CompanyBoardInput>({
    name: '',
    atsProvider: 'greenhouse',
    boardToken: '',
    careersUrl: '',
  });
  const [busy, setBusy] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discovery, setDiscovery] = useState<CompanyDiscoveryResponse | null>(null);
  const [error, setError] = useState('');
  const [touched, setTouched] = useState(false);

  // Bumped whenever the form is reseeded, so a detection that lands after the
  // dialog moved to another board (or another URL) can't overwrite its fields.
  const detectSeqRef = useRef(0);
  useEffect(() => {
    detectSeqRef.current += 1;
    if (!open) return;
    setInput({
      name: board?.name ?? '',
      atsProvider: board && isAtsProvider(board.atsProvider) ? board.atsProvider : 'greenhouse',
      boardToken: board?.boardToken ?? '',
      careersUrl: '',
    });
    setBusy(false);
    setDiscovering(false);
    setDiscovery(null);
    setError('');
    setTouched(false);
  }, [open, board]);

  const editing = board !== null;
  const usingUrl = !editing && input.careersUrl.trim() !== '' && !discovery;
  const validation = boardInputError(editing ? { ...input, careersUrl: '' } : input);

  const detectFromUrl = async () => {
    const raw = input.careersUrl.trim();
    if (!raw || discovering) return;
    const seq = ++detectSeqRef.current;
    setDiscovering(true);
    setError('');
    setDiscovery(null);
    const res = await discoverCompanySource(raw);
    if (seq !== detectSeqRef.current) return;
    setDiscovering(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDiscovery(res.data);
    const d = res.data.discovery;
    setInput((prev) => ({
      name: prev.name.trim() || d.companyName,
      atsProvider: isAtsProvider(d.provider) ? d.provider : prev.atsProvider,
      boardToken: d.boardToken || prev.boardToken,
      careersUrl: d.careersUrl || prev.careersUrl,
    }));
  };

  const save = async () => {
    setTouched(true);
    if (busy || validation) return;
    setBusy(true);
    setError('');
    const payload: CompanyBoardInput = usingUrl
      ? {
          name: '',
          atsProvider: input.atsProvider,
          boardToken: '',
          careersUrl: input.careersUrl,
        }
      : input;
    const res = editing
      ? await updateCompanyBoard(board.id, payload)
      : await addCompanyBoard(payload);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    toast(editing ? `${res.data.name} updated` : `${res.data.name} added`, 'good');
    onSaved(res.data);
    onClose();
  };

  const lockedReason = readOnlyReason(board);
  if (board && lockedReason) {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        icon={Building2}
        title={board.name}
        description={lockedReason}
        footer={
          <button type="button" className={btnCls} onClick={onClose}>
            Close
          </button>
        }
      >
        <div className="space-y-2.5">
          <Field label="Company name">
            <input className={inputCls} value={board.name} readOnly />
          </Field>
          <Field label="Source">
            <input className={inputCls} value={sourceLabel(board.atsProvider)} readOnly />
          </Field>
          <Field label="Board identifier">
            <input className={inputCls} value={board.boardToken || 'None'} readOnly />
          </Field>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={busy || discovering ? () => undefined : onClose}
      icon={Building2}
      title={editing ? `Edit ${board.name}` : 'Add a company board'}
      description={
        editing
          ? 'Point this board at a different ATS or board identifier.'
          : 'Poll a company’s public job board. Only tech roles from it reach Jobs.'
      }
      footer={
        <>
          <button type="button" className={btnCls} disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={primaryBtnCls}
            disabled={busy}
            onClick={() => void save()}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {editing ? 'Save board' : 'Add board'}
          </button>
        </>
      }
    >
      <form
        className="space-y-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {editing ? null : (
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <Field
                label="Careers page URL"
                hint="Paste any company website (e.g. https://www.allstate.com) or public ATS link to auto-detect its legal feed."
              >
                <input
                  className={inputCls}
                  type="url"
                  value={input.careersUrl}
                  onChange={(event) => {
                    const next = event.target.value;
                    detectSeqRef.current += 1;
                    setDiscovering(false);
                    setDiscovery(null);
                    setInput((v) => ({ ...v, careersUrl: next }));
                  }}
                  placeholder="https://www.allstate.com or https://boards.greenhouse.io/acme"
                />
              </Field>
            </div>
            <button
              type="button"
              className={`${btnCls} mt-[1.35rem] shrink-0`}
              disabled={discovering || busy || input.careersUrl.trim() === ''}
              onClick={() => void detectFromUrl()}
            >
              {discovering ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <SearchCheck className="h-3.5 w-3.5" />
              )}
              Detect
            </button>
          </div>
        )}
        {discovery ? (
          <div className="rounded-md border border-good/30 bg-good/10 px-3 py-2 text-xs text-ink1">
            <div className="font-medium text-ink0">{discovery.discovery.summary}</div>
            {discovery.existingCompany ? (
              <div className="mt-1 text-warn">
                Already tracked as <strong>{discovery.existingCompany.name}</strong> (
                {discovery.existingCompany.atsProvider}/{discovery.existingCompany.boardToken}).
                Saving updates that board.
              </div>
            ) : null}
            {discovery.discovery.sampleTitles && discovery.discovery.sampleTitles.length > 0 ? (
              <div className="mt-1 text-ink2">
                Sample roles: {discovery.discovery.sampleTitles.slice(0, 3).join(' · ')}
              </div>
            ) : null}
          </div>
        ) : null}
        <fieldset disabled={usingUrl} className="space-y-2.5 disabled:opacity-60">
          {editing ? null : (
            <legend className="mb-1 text-[11px] text-ink3">Or enter the board by hand</legend>
          )}
          <Field label="Company name" hint="Shown on every role.">
            <input
              className={inputCls}
              value={input.name}
              onChange={(event) => setInput((v) => ({ ...v, name: event.target.value }))}
              placeholder="Acme"
            />
          </Field>
          <Field label="Applicant tracking system">
            <select
              className={inputCls}
              value={input.atsProvider}
              onChange={(event) =>
                setInput((v) => ({ ...v, atsProvider: event.target.value as AtsProvider }))
              }
            >
              {ATS_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {ATS_PROVIDER_INFO[provider].label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Board identifier"
            required={!usingUrl}
            hint={
              input.atsProvider
                ? ATS_PROVIDER_INFO[input.atsProvider].hint
                : 'From the board’s public URL'
            }
          >
            <input
              className={inputCls}
              value={input.boardToken}
              onChange={(event) => setInput((v) => ({ ...v, boardToken: event.target.value }))}
              placeholder="acme"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        </fieldset>
        {(touched && validation) || error ? (
          <p role="alert" className="text-xs text-bad">
            {error || validation}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}
