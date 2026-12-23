import { XIcon } from 'lucide-react';
import type { InboxFolderParam } from '@jobs/jobsPaths';
import { mailLabelText } from './mailUi';
import { EMPTY_FOLDER_TEXT } from './mailThreadsHelpers';

export function InboxEmptyResults({
  folder,
  folderLabel,
  tag,
  roleFiltered,
  senderFiltered,
  query,
  onClearFilters,
}: {
  folder: InboxFolderParam;
  folderLabel: string;
  tag: string;
  roleFiltered: boolean;
  senderFiltered: boolean;
  query: string;
  onClearFilters: {
    search: () => void;
    tag: () => void;
    role: () => void;
    sender: () => void;
  };
}) {
  const description = query
    ? `No ${folder !== 'inbox' ? `${folderLabel.toLowerCase()} ` : ''}${
        tag ? `${mailLabelText(tag)} ` : ''
      }inbox results match “${query}”.`
    : tag
      ? `No ${folder === 'archived' ? 'archived ' : ''}mail in ${mailLabelText(tag)}.`
      : roleFiltered
        ? 'No mail about this role here yet.'
        : senderFiltered
          ? 'No messages from this sender in the current folder.'
          : EMPTY_FOLDER_TEXT[folder];
  const actions = [
    { visible: Boolean(query), kind: 'search', label: 'Clear search' },
    { visible: Boolean(tag), kind: 'tag', label: 'Clear tag' },
    { visible: roleFiltered, kind: 'role', label: 'Show all roles' },
    { visible: senderFiltered, kind: 'sender', label: 'Clear sender' },
  ] as const;

  return (
    <div className="grid justify-items-center gap-2 px-3 py-6 text-center">
      <p className="wrap-anywhere text-[12.5px] leading-relaxed text-ink3" role="status">
        {description}
      </p>
      {actions.some((action) => action.visible) ? (
        <div className="flex flex-wrap justify-center gap-1.5">
          {actions
            .filter((action) => action.visible)
            .map(({ kind, label }) => (
              <button
                tabIndex={0}
                type="button"
                className="mx-text-btn"
                onClick={onClearFilters[kind]}
                key={kind}
              >
                <XIcon aria-hidden />
                {label}
              </button>
            ))}
        </div>
      ) : null}
    </div>
  );
}
