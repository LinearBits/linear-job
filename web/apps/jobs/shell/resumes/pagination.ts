export function pageCount(itemCount: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(Math.max(0, itemCount) / pageSize));
}

export function clampPage(page: number, itemCount: number, pageSize: number): number {
  const lastPage = pageCount(itemCount, pageSize);
  if (!Number.isFinite(page)) return 1;
  return Math.min(lastPage, Math.max(1, Math.trunc(page)));
}

export function pageItems<T>(items: readonly T[], page: number, pageSize: number): T[] {
  if (pageSize <= 0) return [...items];
  const currentPage = clampPage(page, items.length, pageSize);
  const start = (currentPage - 1) * pageSize;
  return items.slice(start, start + pageSize);
}
