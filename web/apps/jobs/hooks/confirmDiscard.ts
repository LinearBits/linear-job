import { requestConfirm } from '@/lib/chrome/confirmDialogStore';

/** Asks before unsaved edits are thrown away; true when the user agrees. */
export function confirmDiscard(body: string): Promise<boolean> {
  return requestConfirm({
    title: 'Discard changes?',
    body,
    confirmLabel: 'Discard changes',
    cancelLabel: 'Keep editing',
  });
}
