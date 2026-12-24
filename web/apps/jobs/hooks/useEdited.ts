import { useState } from 'react';

/** Whether a form's values (plain data) differ from when it opened, for `useUnsavedGuard`. */
export function useEdited(...values: readonly unknown[]): boolean {
  const now = JSON.stringify(values);
  const [opened] = useState(now);
  return now !== opened;
}
