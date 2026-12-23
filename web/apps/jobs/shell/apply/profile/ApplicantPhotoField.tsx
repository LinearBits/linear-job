import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { ImagePlusIcon, Loader2Icon, Trash2Icon, UserRoundIcon } from 'lucide-react';
import {
  deleteApplicantPhoto,
  fetchApplicantPhotoUrl,
  uploadApplicantPhoto,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { APPLY_LABEL } from '../applyUi';

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * The profile photo for forms that ask for one. It saves on its own, apart
 * from the rest of the vault, so picking a file is the whole action.
 */
export function ApplicantPhotoField({
  hasPhoto,
  onChange,
}: {
  hasPhoto: boolean;
  onChange: (hasPhoto: boolean) => void;
}) {
  const inputId = useId();
  const hintId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const { queryClient } = useAppRuntime();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  /** Removing deletes the stored photo at once, so it asks first. */
  const [confirmRemove, setConfirmRemove] = useState(false);

  const { data: fetchedUrl } = useQuery(
    {
      queryKey: ['jobs', 'apply', 'applicant-photo', version],
      enabled: hasPhoto,
      staleTime: 0,
      gcTime: 0,
      queryFn: ({ signal }) => fetchApplicantPhotoUrl(signal),
    },
    queryClient,
  );
  const url = hasPhoto ? (fetchedUrl ?? null) : null;

  useEffect(() => {
    if (!url) return;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [url]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!PHOTO_TYPES.includes(file.type)) {
      setError('Use a JPEG, PNG or WebP image.');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setError('Use an image of 2 MB or less.');
      return;
    }
    setBusy(true);
    try {
      await uploadApplicantPhoto(file);
      onChange(true);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteApplicantPhoto();
      setConfirmRemove(false);
      onChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove the photo');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--jobs-muted-fill)]">
        {url ? (
          <img src={url} alt="Your profile photo" className="size-full object-cover" />
        ) : (
          <UserRoundIcon className="size-6 text-ink3" aria-hidden />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={APPLY_LABEL}>Photo (optional)</span>
        <span id={hintId} className="text-[length:var(--fs-2xs)] text-ink3">
          Only used on forms that ask for one. JPEG, PNG or WebP, up to 2 MB.
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <label
            htmlFor={inputId}
            className="jobs-btn-soft cursor-pointer has-[:disabled]:opacity-50 focus-within:outline-none focus-within:ring-2 focus-within:ring-[var(--jh-glow)]"
          >
            {busy ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <ImagePlusIcon className="size-3.5" aria-hidden />
            )}
            {hasPhoto ? 'Replace photo' : 'Upload photo'}
            <input
              ref={fileRef}
              id={inputId}
              type="file"
              accept={PHOTO_TYPES.join(',')}
              aria-describedby={hintId}
              disabled={busy}
              className="sr-only"
              onChange={(e) => void choose(e.target.files?.[0])}
            />
          </label>
          {hasPhoto && !confirmRemove ? (
            <button
              tabIndex={busy ? -1 : 0}
              type="button"
              className="jobs-btn-soft"
              disabled={busy}
              onClick={() => setConfirmRemove(true)}
            >
              <Trash2Icon className="size-3.5" aria-hidden />
              Remove
            </button>
          ) : null}
          {hasPhoto && confirmRemove ? (
            <span role="group" aria-label="Remove your photo?" className="flex items-center gap-1">
              <span className="text-[length:var(--fs-2xs)] text-bad">Remove your photo?</span>
              <button
                tabIndex={busy ? -1 : 0}
                type="button"
                className="jobs-btn-soft text-bad"
                disabled={busy}
                onClick={() => void remove()}
              >
                Remove
              </button>
              <button
                tabIndex={busy ? -1 : 0}
                type="button"
                className="jobs-btn-soft"
                disabled={busy}
                onClick={() => setConfirmRemove(false)}
              >
                Keep
              </button>
            </span>
          ) : null}
        </div>
        {error ? (
          <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
