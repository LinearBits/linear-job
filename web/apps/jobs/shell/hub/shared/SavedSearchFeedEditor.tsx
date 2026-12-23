import { XIcon } from 'lucide-react';
import { RawJsonView } from '@linearbits/sdk/ui';
import type { SavedSearchFeedConfig, WebhookTestResult } from '@jobs/shell/jobs/data/featuresApi';

interface SavedSearchFeedEditorProps {
  searchName?: string | undefined;
  feed?: SavedSearchFeedConfig | undefined;
  webhookDraft: string;
  onWebhookDraftChange: (value: string) => void;
  webhookTestBusy: boolean;
  webhookTest: WebhookTestResult | null;
  onDismissWebhookTest: () => void;
  onClose: () => void;
  onSaveFeed: (rotate: boolean) => void;
  onRunWebhookTest: (dryRun: boolean) => void;
}

/** Feed URLs and webhook delivery test panel for a selected saved search. */
export function SavedSearchFeedEditor({
  searchName,
  feed,
  webhookDraft,
  onWebhookDraftChange,
  webhookTestBusy,
  webhookTest,
  onDismissWebhookTest,
  onClose,
  onSaveFeed,
  onRunWebhookTest,
}: SavedSearchFeedEditorProps) {
  return (
    <div className="mt-2.5 flex flex-col gap-2 rounded-lg border border-edge bg-panel2/60 p-2.5 text-[length:var(--fs-xs)]">
      <div className="flex items-center justify-between">
        <span className="min-w-0 truncate font-semibold text-ink">
          Feed and webhook
          {searchName ? ` · ${searchName}` : ''}
        </span>
        <button
          tabIndex={0}
          type="button"
          onClick={onClose}
          className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 hover:bg-panel hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          aria-label="Close feed settings"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          type="url"
          value={webhookDraft}
          onChange={(e) => onWebhookDraftChange(e.target.value)}
          placeholder="https://hooks.example.com/jobs (optional)"
          className="h-7 min-w-[12rem] flex-1 rounded-md border border-edge bg-panel px-2 text-ink"
        />
        <button
          tabIndex={0}
          type="button"
          onClick={() => onSaveFeed(false)}
          className="jobs-primary-btn h-7 rounded-md px-2.5 font-semibold"
        >
          {feed?.feedToken ? 'Save' : 'Turn on feed'}
        </button>
        {feed?.feedToken && (
          <button
            tabIndex={0}
            type="button"
            onClick={() => onSaveFeed(true)}
            className="h-7 rounded-md border border-edge px-2.5 font-semibold text-ink2 hover:bg-panel"
            title="Issue a new feed link; the old RSS and JSON links stop working"
          >
            Rotate link
          </button>
        )}
        <button
          tabIndex={webhookTestBusy ? -1 : 0}
          type="button"
          disabled={webhookTestBusy}
          onClick={() => onRunWebhookTest(true)}
          className="h-7 rounded-md border border-edge px-2.5 font-semibold text-ink2 hover:bg-panel disabled:opacity-50"
        >
          Preview payload
        </button>
        <button
          tabIndex={0}
          type="button"
          disabled={webhookTestBusy || !webhookDraft.trim()}
          onClick={() => onRunWebhookTest(false)}
          className="h-7 rounded-md border border-edge px-2.5 font-semibold text-ink2 hover:bg-panel disabled:opacity-50"
        >
          Send test
        </button>
      </div>
      {webhookTest ? (
        <div className="rounded-lg border border-edge bg-panel p-2 text-[11px] text-ink2">
          <div className="mb-1 flex items-center justify-between font-medium text-ink">
            <span>
              {webhookTest.previewOnly
                ? `${webhookTest.format.toUpperCase()} dry-run preview (${webhookTest.matchCount} match${webhookTest.matchCount === 1 ? '' : 'es'})`
                : webhookTest.delivered
                  ? `Delivered to ${webhookTest.format.toUpperCase()} (HTTP ${webhookTest.statusCode ?? 200})`
                  : `Delivery failed: ${webhookTest.error || `HTTP ${webhookTest.statusCode ?? 500}`}`}
            </span>
            <button
              tabIndex={0}
              type="button"
              onClick={onDismissWebhookTest}
              className="rounded text-ink3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              Dismiss
            </button>
          </div>
          <RawJsonView
            data={webhookTest.payload}
            copyLabel="Copy webhook payload"
            className="max-h-36"
          />
        </div>
      ) : null}
      {feed?.rssFeedUrl && (
        <div className="flex flex-wrap gap-3 text-ink2">
          <a
            href={feed.rssFeedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[var(--jh-ink)] hover:underline"
          >
            Open RSS feed
          </a>
          <a
            href={feed.jsonFeedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[var(--jh-ink)] hover:underline"
          >
            Open JSON feed
          </a>
        </div>
      )}
    </div>
  );
}
