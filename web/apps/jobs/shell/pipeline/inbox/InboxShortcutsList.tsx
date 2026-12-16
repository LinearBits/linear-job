import { MOD_KEY_LABEL } from './mailUi';

const SHORTCUTS: [string, string][] = [
  ['J / K', 'Next / previous conversation'],
  ['E', 'Archive (or move back to the inbox)'],
  ['S', 'Star'],
  ['B', 'Snooze'],
  ['L', 'Tag'],
  ['U', 'Mark unread'],
  ['#', 'Delete'],
  ['R', 'Reply'],
  ['X', 'Select'],
  ['C', 'Compose'],
  ['/', 'Search'],
  ['Esc', 'Close or clear selection'],
  [`${MOD_KEY_LABEL} ↵`, 'Send'],
];

export function InboxShortcutsList() {
  return (
    <div className="grid gap-1 p-1.5">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[12.5px]">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="contents">
            <dt className="flex gap-0.5">
              {keys.split(' ').map((k) =>
                k === '/' && keys.length > 1 ? (
                  <span key={k} className="text-ink3">
                    /
                  </span>
                ) : (
                  <kbd key={k} className="mx-kbd">
                    {k}
                  </kbd>
                ),
              )}
            </dt>
            <dd className="text-ink2">{what}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-[11.5px] text-ink3">
        Search understands <code>from:</code>, <code>tag:</code>, <code>is:unread</code>,{' '}
        <code>is:starred</code>, <code>is:waiting</code>, <code>in:sent</code>,{' '}
        <code>in:trash</code>.
      </p>
    </div>
  );
}
