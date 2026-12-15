import { useEffect, useState } from 'react';
import { ArchiveRestore, Loader2 } from 'lucide-react';
import { Dialog, btnCls, Field, inputCls, primaryBtnCls } from './host';
import type { ModeratedJob } from './jobsAdminApi';
import { isRoleCategory, ROLE_CATEGORIES, roleLabel, type RoleCategory } from './jobsVocabulary';

/**
 * The category a restore starts on: the classifier's verdict when it names a
 * tech role, else the category the row already carries, else none — so a
 * restore of a genuinely ambiguous title makes the operator choose.
 */
export function defaultRestoreCategory(job: ModeratedJob): RoleCategory | '' {
  if (!job.hidden && isRoleCategory(job.roleCategory)) return job.roleCategory;
  if (isRoleCategory(job.suggestedRole)) return job.suggestedRole;
  if (isRoleCategory(job.roleCategory)) return job.roleCategory;
  return '';
}

export function RestoreJobDialog({
  job,
  onClose,
  onRestore,
}: {
  job: ModeratedJob | null;
  onClose: () => void;
  onRestore: (job: ModeratedJob, category: RoleCategory) => Promise<string | null>;
}) {
  const [category, setCategory] = useState<RoleCategory | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!job) return;
    setCategory(defaultRestoreCategory(job));
    setBusy(false);
    setError('');
  }, [job]);

  const submit = async () => {
    if (!job || !category) {
      setError('Choose the role category it belongs under.');
      return;
    }
    setBusy(true);
    setError('');
    const failure = await onRestore(job, category);
    setBusy(false);
    if (failure) setError(failure);
    else onClose();
  };

  const suggestion = job && isRoleCategory(job.suggestedRole) ? roleLabel(job.suggestedRole) : null;
  const recategorizing = job != null && !job.hidden;

  return (
    <Dialog
      open={job !== null}
      onClose={busy ? () => undefined : onClose}
      icon={ArchiveRestore}
      title={recategorizing ? 'Change role category' : 'Restore to the board'}
      description={job ? `${job.title} · ${job.companyName}` : ''}
      footer={
        <>
          <button type="button" className={btnCls} disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={primaryBtnCls}
            disabled={busy || !category}
            onClick={() => void submit()}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {recategorizing ? 'Save category' : 'Restore'}
          </button>
        </>
      }
    >
      <div className="space-y-2.5">
        <p className="text-xs text-ink2">
          {recategorizing
            ? 'The posting will appear under the selected category in search and alerts.'
            : 'The posting will return to search and alerts under the selected category.'}
        </p>
        <Field
          label="Role category"
          required
          hint={
            suggestion
              ? `The classifier now reads it as ${suggestion}.`
              : 'The classifier reads it as not a tech role; choose where it belongs.'
          }
        >
          <select
            className={inputCls}
            value={category}
            onChange={(event) => setCategory(event.target.value as RoleCategory | '')}
          >
            <option value="">Choose a category…</option>
            {ROLE_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {roleLabel(value)}
              </option>
            ))}
          </select>
        </Field>
        {error ? (
          <p role="alert" className="text-xs text-bad">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
