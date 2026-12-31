import type { ReactNode } from 'react';
import { ArrowUpRightIcon, CheckIcon, ClipboardPasteIcon, Loader2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { AIProviderId } from '@/lib/integrations/aiProviderLabels';
import { AI_PROVIDER_KEY_GUIDES, type ProviderKeyHandoff } from './aiKeyProviders';

type StepState = 'done' | 'current' | 'todo';

function Step({
  n,
  state,
  title,
  children,
}: {
  n: number;
  state: StepState;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li
      className="relative flex min-w-0 gap-2.5 pb-3 last:pb-0"
      data-step={n}
      data-state={state}
      aria-current={state === 'current' ? 'step' : undefined}
    >
      <span
        aria-hidden
        className="absolute left-[11px] top-6 bottom-0 w-px bg-edge group-last:hidden"
      />
      <span
        aria-hidden
        className={cn(
          'relative z-[1] grid size-[23px] shrink-0 place-items-center rounded-full border text-[length:var(--fs-tight,11px)] font-semibold',
          state === 'done' && 'border-good bg-good text-[var(--accent-contrast)]',
          state === 'current' && 'border-accent bg-accent/10 text-accent',
          state === 'todo' && 'border-edge bg-panel text-ink3',
        )}
      >
        {state === 'done' ? <CheckIcon className="size-3" /> : n}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p
          className={cn(
            'text-[length:var(--fs-xs)] font-semibold',
            state === 'todo' ? 'text-ink3' : 'text-ink',
          )}
        >
          {title}
        </p>
        {children ? <div className="mt-1 min-w-0">{children}</div> : null}
      </div>
    </li>
  );
}

/**
 * The three-step key hand-off every BYOK surface shares: open the provider's
 * Create API Key page, create and copy a key there, come back and paste it.
 * The key input itself is the host's (`children`), so each surface keeps its
 * own connect/verify behaviour.
 */
export function ProviderKeyHandoffSteps({
  provider,
  label,
  handoff,
  configured = false,
  connecting = false,
  disabled = false,
  onPasteFromClipboard,
  children,
}: {
  provider: AIProviderId;
  label: string;
  handoff: ProviderKeyHandoff;
  configured?: boolean;
  connecting?: boolean;
  disabled?: boolean;
  onPasteFromClipboard?: (() => void) | undefined;
  children: ReactNode;
}) {
  const guide = AI_PROVIDER_KEY_GUIDES[provider];
  const phase = handoff.provider === provider ? handoff.phase : 'idle';
  const opened = phase === 'waiting' || phase === 'returned';
  const step1: StepState = opened || connecting ? 'done' : 'current';
  const step2: StepState =
    phase === 'returned' || connecting ? 'done' : opened ? 'current' : 'todo';
  const step3: StepState = phase === 'returned' || connecting ? 'current' : 'todo';

  let guideHost = '';
  if (guide.createKeyUrl) {
    try {
      guideHost = new URL(guide.createKeyUrl).host;
    } catch {
      guideHost = '';
    }
  }

  return (
    <ol
      className="m-0 list-none rounded-xl border border-edge bg-panel2/30 p-2.5"
      aria-label={`Connect ${label} in three steps`}
      data-testid="ai-key-handoff"
    >
      {guide.createKeyUrl ? (
        <Step
          n={1}
          state={step1}
          title={opened ? `${guide.appName} is open in another tab` : `Open ${guide.appName}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              tabIndex={disabled ? -1 : 0}
              type="button"
              disabled={disabled}
              onClick={() => handoff.start(provider)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[length:var(--fs-xs)] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70',
                opened || configured
                  ? 'border border-edge bg-panel text-ink2 hover:border-edge2 hover:text-ink'
                  : 'bg-accent text-[var(--accent-contrast)] shadow-sm hover:opacity-90',
              )}
            >
              {opened
                ? `Open ${guide.appName} again`
                : configured
                  ? `Create a new key on ${guide.appName}`
                  : `Open ${guide.appName}`}
              <ArrowUpRightIcon className="size-3.5" aria-hidden />
            </button>
            {guideHost ? (
              <span className="truncate text-[length:var(--fs-2xs)] text-ink3">{guideHost}</span>
            ) : null}
          </div>
          {phase === 'blocked' ? (
            <p role="alert" className="mt-1.5 text-[length:var(--fs-2xs)] text-warn">
              Your browser blocked the new tab.{' '}
              <a
                href={guide.createKeyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline"
                onClick={() => handoff.markOpened(provider)}
              >
                Open {guide.appName}
              </a>{' '}
              instead.
            </p>
          ) : null}
        </Step>
      ) : (
        <Step n={1} state="todo" title={guide.steps[0]} />
      )}
      <Step
        n={2}
        state={step2}
        title={guide.createKeyUrl ? 'Create a key and copy it' : 'Configure endpoint & model'}
      >
        <p className="text-[length:var(--fs-2xs)] text-ink3">{guide.steps[1]}</p>
      </Step>
      <Step
        n={3}
        state={step3}
        title={guide.createKeyUrl ? 'Come back and paste it here' : 'Save & test connection'}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          {children}
          {onPasteFromClipboard ? (
            <button
              tabIndex={disabled || connecting ? -1 : 0}
              type="button"
              disabled={disabled || connecting}
              onClick={onPasteFromClipboard}
              className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-edge bg-panel px-2.5 py-1 text-[length:var(--fs-2xs)] font-semibold text-ink2 hover:border-edge2 hover:text-ink disabled:opacity-50"
            >
              <ClipboardPasteIcon className="size-3.5" aria-hidden />
              Paste copied key
            </button>
          ) : null}
          <p role="status" className="text-[length:var(--fs-2xs)] text-ink3">
            {connecting ? (
              <span className="inline-flex items-center gap-1 text-ink2">
                <Loader2Icon
                  className="size-3 animate-spin motion-reduce:animate-none"
                  aria-hidden
                />
                Checking the key with {label}…
              </span>
            ) : phase === 'waiting' ? (
              'Waiting for you — copy the key, switch back to this tab and it connects on its own.'
            ) : phase === 'returned' ? (
              'Welcome back. Paste the key you copied (⌘V / Ctrl+V) to connect.'
            ) : null}
          </p>
        </div>
      </Step>
    </ol>
  );
}
