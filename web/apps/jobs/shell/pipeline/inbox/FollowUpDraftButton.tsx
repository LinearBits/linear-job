import { useEffect, useRef, useState } from 'react';
import { Loader2Icon, SparklesIcon } from 'lucide-react';
import { draftFollowUp } from '@jobs/shell/apply/kits/kitsApi';

/**
 * Drafts a follow-up for the application a thread is linked to, from its
 * status, dates and latest mail, and hands the body to the reply box.
 */
export function FollowUpDraftButton({
  applicationId,
  onDraft,
}: {
  applicationId: string;
  onDraft: (body: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A draft that arrives after the reader moved to another thread is dropped,
  // never pasted into that thread's reply.
  const currentApp = useRef(applicationId);
  useEffect(() => {
    currentApp.current = applicationId;
    setError(null);
  }, [applicationId]);
  useEffect(
    () => () => {
      currentApp.current = '';
    },
    [],
  );
  return (
    <span className="inline-flex items-center gap-2">
      <button
        tabIndex={busy ? -1 : 0}
        type="button"
        className="jobs-btn-soft"
        disabled={busy}
        onClick={() => {
          const asked = applicationId;
          setBusy(true);
          setError(null);
          draftFollowUp(asked)
            .then((draft) => {
              if (currentApp.current === asked) onDraft(draft.body);
            })
            .catch((err: unknown) => {
              if (currentApp.current === asked)
                setError(err instanceof Error ? err.message : 'Could not draft a follow-up');
            })
            .finally(() => setBusy(false));
        }}
      >
        {busy ? (
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : (
          <SparklesIcon className="h-3.5 w-3.5" aria-hidden />
        )}
        Draft follow-up
      </button>
      {error ? (
        <span role="alert" className="text-[length:var(--fs-2xs)] text-bad">
          {error}
        </span>
      ) : null}
    </span>
  );
}
