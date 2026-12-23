import { KeyRoundIcon, Loader2Icon } from 'lucide-react';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { useAuthOptional } from '@/platform/session/authContext';
import { useResumeAiRoute } from '../studio/useStudioServices';

export function useResumeImportGate(enabled = true) {
  const auth = useAuthOptional();
  const guest = !auth?.userId || auth.isAnonymous;
  const { route, loading, refresh } = useResumeAiRoute({ enabled, fresh: true });
  const status = guest
    ? 'guest'
    : loading
      ? 'checking'
      : !route
        ? 'error'
        : route.available && (route.source === 'byok' || route.source === 'platform')
          ? 'ready'
          : 'missing';
  return { status, refresh } as const;
}

export function ResumeImportGate({
  access,
  onOpenSettings,
  compact = false,
}: {
  access: ReturnType<typeof useResumeImportGate>;
  onOpenSettings: () => void;
  compact?: boolean;
}) {
  const { status, refresh } = access;
  const guest = status === 'guest';
  const checking = status === 'checking';
  const error = status === 'error';
  return (
    <section
      className={compact ? 'resume-intake resume-intake--compact' : 'resume-intake'}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => event.preventDefault()}
    >
      {checking ? (
        <Loader2Icon aria-hidden className="size-5 animate-spin text-ink3" />
      ) : (
        <KeyRoundIcon aria-hidden className="size-5 text-ink2" />
      )}
      <div className="resume-intake__copy" role={error ? 'alert' : 'status'}>
        <h2 className="resume-intake__title">
          {guest
            ? 'Sign in to import a résumé'
            : checking
              ? 'Checking your AI provider…'
              : error
                ? 'Couldn’t check your AI provider'
                : 'Connect an AI key to import a résumé'}
        </h2>
        {!checking && (
          <p className="resume-intake__hint">
            {error
              ? 'Try again before choosing a file.'
              : guest
                ? 'Sign in and connect a provider key to import a file. You can still edit manually.'
                : 'Add a key or set a connected provider as active for Résumé AI. You can still edit manually.'}
          </p>
        )}
      </div>
      {!checking && (
        <div className="resume-intake__actions">
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-hue"
            onClick={
              guest
                ? () => openAuthDialog({ source: 'jobs-resume-import' })
                : error
                  ? refresh
                  : onOpenSettings
            }
          >
            {guest ? 'Sign in' : error ? 'Try again' : 'Connect AI key'}
          </button>
        </div>
      )}
    </section>
  );
}
