import { useEffect, useState } from 'react';
import { Award, BadgeCheck, ExternalLink } from 'lucide-react';
import { absoluteVerifyUrl } from '@linearbits/shared/api/appLinks';
import { listCredentials, type Credential } from '@linearbits/shared/api/credentialsApi';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { LEARN_LINKS } from '@jobs/jobsPaths';
import { LearnLink } from '@jobs/shell/components/LearnLink';

const KIND_LABEL: Record<Credential['subjectKind'], string> = {
  certification: 'Certification',
  track: 'Track mastery',
  problem: 'Problem mastery',
  interview: 'Interview attestation',
};

function humanize(id: string): string {
  return id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function credentialLabel(credential: Credential): string {
  return `${KIND_LABEL[credential.subjectKind]} · ${humanize(credential.subjectId)}`;
}

/** The note line that records an attached credential; the verify link is the identity. */
export function credentialNoteLine(credential: Credential): string {
  return `Verified credential: ${credentialLabel(credential)} — ${absoluteVerifyUrl(credential.publicSlug)}`;
}

/** Verify links already attached to an application's notes. */
function attachedVerifyUrls(notes: string): Set<string> {
  const urls = new Set<string>();
  for (const match of notes.matchAll(/https?:\/\/\S+\/verify\/[\w-]+/g)) urls.add(match[0]);
  return urls;
}

/**
 * Attach a LinearBits credential to an application. It is recorded in the
 * application's notes as a public verify link, so it travels with the
 * application into exports and is ready to paste into a recruiter reply.
 */
export function CredentialPicker({
  notes,
  disabled,
  onAttach,
}: {
  notes: string;
  disabled: boolean;
  onAttach: (credential: Credential) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<
    { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; credentials: Credential[] }
  >({ phase: 'loading' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const attached = attachedVerifyUrls(notes);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setState({ phase: 'loading' });
    void listCredentials().then((result) => {
      if (!alive) return;
      setState(
        result.ok
          ? {
              phase: 'ready',
              credentials: result.data.filter((credential) => credential.status === 'issued'),
            }
          : { phase: 'error' },
      );
    });
    return () => {
      alive = false;
    };
  }, [open]);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          <Award className="h-3.5 w-3.5" aria-hidden />
          {open ? 'Hide credentials' : 'Attach a credential'}
        </Button>
        <LearnLink
          href={LEARN_LINKS.certifications()}
          className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3 hover:text-accent"
        >
          Manage in Certifications
          <ExternalLink className="h-3 w-3" aria-hidden />
        </LearnLink>
      </div>
      {open ? (
        state.phase === 'loading' ? (
          <Skeleton className="h-16 w-full" />
        ) : state.phase === 'error' ? (
          <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
            Your credentials could not be loaded. Try again in a moment.
          </p>
        ) : state.credentials.length === 0 ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">
            You have no issued credentials yet. Earn one in Certifications, then attach it here.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--jobs-hairline)]" aria-label="Your credentials">
            {state.credentials.map((credential) => {
              const isAttached = attached.has(absoluteVerifyUrl(credential.publicSlug));
              return (
                <li
                  key={credential.id}
                  className="flex items-center gap-2 py-1.5 first:pt-0 last:pb-0"
                >
                  <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-good" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-ink">
                    {credentialLabel(credential)}
                  </span>
                  <Button
                    size="xs"
                    variant={isAttached ? 'quiet' : 'ghost'}
                    disabled={disabled || isAttached}
                    loading={busyId === credential.id}
                    onClick={() => {
                      setBusyId(credential.id);
                      void onAttach(credential).finally(() => setBusyId(null));
                    }}
                  >
                    {isAttached ? 'Attached' : 'Attach'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )
      ) : null}
    </div>
  );
}
