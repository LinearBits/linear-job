import { useEffect } from 'react';

export const DEFAULT_DOCUMENT_TITLE = 'LinearBits';

export function pageTitle(label: string): string {
  const trimmed = label.trim();
  return trimmed ? `${trimmed} | ${DEFAULT_DOCUMENT_TITLE}` : DEFAULT_DOCUMENT_TITLE;
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    if (typeof document !== 'undefined') document.title = title;
  }, [title]);
}
