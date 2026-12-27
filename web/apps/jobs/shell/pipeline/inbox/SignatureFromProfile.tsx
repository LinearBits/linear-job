import { UserRoundIcon } from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useTemplateProfile } from '@jobs/shell/apply/templates/useTemplateProfile';
import { signatureFromProfile } from './mailSignature';

/**
 * Write the signature from the applicant profile. With text already there it
 * joins underneath, so nothing typed is lost.
 */
export function SignatureFromProfile({
  value,
  disabled,
  maxLength,
  onChange,
}: {
  readonly value: string;
  readonly disabled?: boolean | undefined;
  readonly maxLength: number;
  readonly onChange: (signature: string) => void;
}) {
  const inRouter = useInRouterContext();
  const built = signatureFromProfile(useTemplateProfile());
  if (!built) {
    return inRouter ? (
      <p className="text-[12px] leading-snug text-ink3">
        Add your name to{' '}
        <Link to={JOBS_PATHS.applyProfile} className="font-medium text-ink2 hover:underline">
          your profile
        </Link>{' '}
        and we can write this for you.
      </p>
    ) : null;
  }
  const written = value.trim();
  if (written.includes(built)) return null;
  const next = written ? `${written}\n${built}` : built;
  return (
    <button
      type="button"
      tabIndex={0}
      className="jobs-btn-soft justify-self-start"
      disabled={disabled || next.length > maxLength}
      title={built}
      onClick={() => onChange(next)}
    >
      <UserRoundIcon className="size-3.5" aria-hidden />
      {written ? 'Add my profile details' : 'Write it from my profile'}
    </button>
  );
}
