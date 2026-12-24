import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';

interface DiscardQuestion {
  open: boolean;
  agreedAt: number;
}

const DISCARD_QUESTION_TOKEN = createRuntimeToken<DiscardQuestion>('jobs/discard-question');

function questionOf(runtime: AppRuntime): DiscardQuestion {
  return runtime.get(DISCARD_QUESTION_TOKEN, () => ({ open: false, agreedAt: 0 }));
}

/** True while "Discard changes?" is on screen. */
export function isAskingToDiscard(runtime: AppRuntime = currentAppRuntime()): boolean {
  return questionOf(runtime).open;
}

/**
 * True while the question is on screen, and just after a yes: the edits it
 * dropped stay mounted until the next page has loaded, and must not save themselves.
 */
export function isDiscarding(runtime: AppRuntime = currentAppRuntime()): boolean {
  const question = questionOf(runtime);
  return question.open || Date.now() - question.agreedAt < 5000;
}

/** Counts a page's own "discard?" dialog as the question until the result is called. */
export function holdDiscardQuestion(runtime: AppRuntime = currentAppRuntime()): () => void {
  const question = questionOf(runtime);
  question.open = true;
  return () => {
    question.open = false;
  };
}

/**
 * Asks before unsaved edits are thrown away; true when the user agrees. One
 * question at a time: a second request while it is open is refused.
 */
export async function confirmDiscard(
  body: string,
  runtime: AppRuntime = currentAppRuntime(),
): Promise<boolean> {
  const question = questionOf(runtime);
  if (question.open) return false;
  question.open = true;
  try {
    const agreed = await requestConfirm({
      title: 'Discard changes?',
      body,
      confirmLabel: 'Discard changes',
      cancelLabel: 'Keep editing',
    });
    if (agreed) question.agreedAt = Date.now();
    return agreed;
  } finally {
    question.open = false;
  }
}
