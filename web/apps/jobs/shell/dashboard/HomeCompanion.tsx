import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLinkIcon, Loader2Icon, PuzzleIcon } from 'lucide-react';
import { useAuth } from '@/platform/session/authContext';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { JobsSegmented, type JobsSegment } from '@jobs/design/components/JobsCommandRow';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  companionCan,
  type CompanionCaptureChoice,
  type CompanionCaptureMode,
} from '@jobs/shell/hub/shared/companionCapabilities';
import { companionConnectionIssue } from '@jobs/shell/hub/shared/companionConnectionIssue';
import { CompanionReloadHint } from '@jobs/shell/hub/shared/CompanionReloadHint';
import {
  storeLinkForThisBrowser,
  useCompanionBrowser,
  useExtensionStoreLinks,
} from '@jobs/shell/hub/shared/extensionStoreLinks';
import {
  CONFIRM_IN_COMPANION,
  quickPairCompanion,
} from '@jobs/shell/hub/shared/quickPairCompanion';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';

const MODES: readonly JobsSegment<CompanionCaptureChoice>[] = [
  { id: 'ask', label: 'Ask me' },
  { id: 'automatic', label: 'Automatic' },
];

const MODE_TEXT: Readonly<Record<CompanionCaptureMode, string>> = {
  manual: 'Choose what Companion does when you open a job on Indeed, LinkedIn or a company site.',
  ask: 'Companion checks each job you open against your pipeline and asks before adding a new one.',
  automatic:
    'Each job you open is added with its link, website and match. One you already have is never added twice.',
};

const FINISH_IN_CHROME =
  'Finish in the tab that just opened: Companion needs your OK to read job sites.';
/** A Companion that has not answered by now is not going to on its own. */
const FIRST_ANSWER_MS = 4_000;

function Row({ text, note, children }: { text: string; note?: string; children?: ReactNode }) {
  return (
    <section aria-labelledby="home-companion" className="jobs-home-companion">
      <PuzzleIcon className="size-4 shrink-0 text-ink3" aria-hidden />
      <div className="min-w-0 flex-[1_1_16rem]">
        <h2 id="home-companion" className="text-[13px] font-semibold text-ink">
          Jobs you open
        </h2>
        <p className="text-[12px] leading-5 text-ink3">{text}</p>
        <p role="status" className="text-[length:var(--fs-xs)] leading-5 text-ink2">
          {note}
        </p>
      </div>
      {children}
    </section>
  );
}

/** How jobs opened anywhere in Chrome reach the pipeline, and the switch for it. */
export function HomeCompanion() {
  const enabled = useFeatureFlag('jobs_extension');
  const { impersonating } = useAuth();
  const browser = useCompanionBrowser();
  if (!enabled || impersonating || browser !== 'supported') return null;
  return <CompanionRow />;
}

function CompanionRow() {
  const bridge = useCompanionBridge();
  const { state } = bridge;
  const storeLink = storeLinkForThisBrowser(useExtensionStoreLinks());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [waited, setWaited] = useState(false);
  const issue = companionConnectionIssue(state);

  useEffect(() => {
    if (!state.installed) return;
    const timer = window.setTimeout(() => setWaited(true), FIRST_ANSWER_MS);
    return () => window.clearTimeout(timer);
  }, [state.installed]);
  useEffect(() => setNote(''), [state.captureMode, state.connected, state.pairingPending]);

  if (!state.installed) {
    return (
      <Row text="Job Companion recognizes jobs on Indeed, LinkedIn and company sites, and adds them here.">
        {storeLink ? (
          <a
            href={storeLink.href}
            target="_blank"
            rel="noopener noreferrer"
            className="jobs-card__link"
          >
            Get Job Companion
            <ExternalLinkIcon className="size-3" aria-hidden />
          </a>
        ) : (
          <Link to={JOBS_PATHS.extensionSupport} className="jobs-card__link">
            Set up Job Companion
          </Link>
        )}
        <CompanionReloadHint className="jobs-card__link" />
      </Row>
    );
  }

  if (!state.connected || issue) {
    if (!issue && state.appBase === null && !waited) {
      return <Row text="Checking Job Companion in this Chrome…" />;
    }
    const connect = async () => {
      if (busy) return;
      setBusy(true);
      const out = await quickPairCompanion({
        pairBrowser: bridge.pairBrowser,
        restart: issue?.kind === 'pending',
      });
      setBusy(false);
      setNote(out.ok ? (out.pending ? CONFIRM_IN_COMPANION : '') : out.error);
    };
    return (
      <Row
        text={issue?.detail ?? 'Job Companion is installed. Connect it to add jobs here.'}
        note={note}
      >
        <button
          tabIndex={busy ? -1 : 0}
          type="button"
          disabled={busy}
          onClick={() => void connect()}
          className="jobs-card__link"
        >
          {busy ? <Loader2Icon className="size-3 animate-spin" aria-hidden /> : null}
          {issue ? issue.action : 'Connect'}
        </button>
      </Row>
    );
  }

  if (!companionCan(state, 'captureMode') || !state.captureMode) {
    return (
      <Row text="Job Companion is connected. Update it to have the jobs you open added for you.">
        <Link to={JOBS_PATHS.extensionSupport} className="jobs-card__link">
          How to update
        </Link>
      </Row>
    );
  }

  const choose = async (mode: CompanionCaptureChoice) => {
    if (busy || mode === state.captureMode) return;
    setBusy(true);
    setNote('');
    try {
      const { finishInChrome } = await bridge.setCaptureMode(mode);
      if (finishInChrome) setNote(FINISH_IN_CHROME);
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not change this. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row text={MODE_TEXT[state.captureMode]} note={note}>
      <JobsSegmented
        label="Jobs you open"
        size="sm"
        value={state.captureMode === 'manual' ? null : state.captureMode}
        options={MODES}
        onChange={(mode) => void choose(mode)}
      />
    </Row>
  );
}
