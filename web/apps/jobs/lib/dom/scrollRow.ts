/**
 * Which ends of a sideways row hide content: `"start"`, `"end"`, both, or `""`
 * when everything fits.
 */
export function scrollRowEdges(row: HTMLElement): string {
  const hidden = row.scrollWidth - row.clientWidth;
  if (hidden <= 1) return '';
  // RTL rows report a negative scrollLeft.
  const left = Math.abs(row.scrollLeft);
  return [left > 1 ? 'start' : '', left < hidden - 1 ? 'end' : ''].filter(Boolean).join(' ');
}

/**
 * Scrolls `item` into view inside `row` sideways only, so the page never jumps,
 * leaving `margin` px clear of the faded edge.
 */
export function revealInRow(row: HTMLElement, item: HTMLElement, margin = 24): void {
  if (row.scrollWidth <= row.clientWidth) return;
  const bounds = row.getBoundingClientRect();
  const box = item.getBoundingClientRect();
  if (box.left < bounds.left + margin) {
    row.scrollLeft -= bounds.left + margin - box.left;
  } else if (box.right > bounds.right - margin) {
    row.scrollLeft += Math.min(
      box.right - (bounds.right - margin),
      // Never push the item's own start past the leading edge.
      box.left - bounds.left - margin,
    );
  }
}

/**
 * Attaches scroll, resize, and mutation observers to maintain `data-scroll-edges`
 * on an overflowing horizontal row. Returns a cleanup callback.
 */
export function observeScrollRow(row: HTMLElement): () => void {
  let frame = 0;
  const update = () => {
    frame = 0;
    const edges = scrollRowEdges(row);
    if (edges) row.dataset.scrollEdges = edges;
    else delete row.dataset.scrollEdges;
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  update();
  row.addEventListener('scroll', schedule, { passive: true });
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
  resize?.observe(row);
  const mutations =
    typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule);
  mutations?.observe(row, { childList: true, subtree: true, characterData: true });
  return () => {
    row.removeEventListener('scroll', schedule);
    resize?.disconnect();
    mutations?.disconnect();
    if (frame) cancelAnimationFrame(frame);
  };
}
