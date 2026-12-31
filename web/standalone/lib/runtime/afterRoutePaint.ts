const POLL_MS = 150;
const LIMIT_MS = 6_000;
const IDLE_TIMEOUT_MS = 2_000;

type IdleScope = { requestIdleCallback?: (cb: () => void, opts: { timeout: number }) => number };

function routePainted(): boolean {
  return (
    document.querySelector('[data-route]') !== null &&
    document.querySelector('[data-route-skeleton]') === null
  );
}

export function afterRoutePaint(task: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const deadline = Date.now() + LIMIT_MS;
  const state = { cancelled: false, timer: 0 };
  const run = () => {
    if (!state.cancelled) task();
  };
  const check = () => {
    if (!routePainted() && Date.now() < deadline) {
      state.timer = window.setTimeout(check, POLL_MS);
      return;
    }
    const idle = (window as unknown as IdleScope).requestIdleCallback;
    if (typeof idle === 'function') idle.call(window, run, { timeout: IDLE_TIMEOUT_MS });
    else state.timer = window.setTimeout(run, 1);
  };
  state.timer = window.setTimeout(check, 0);
  return () => {
    state.cancelled = true;
    window.clearTimeout(state.timer);
  };
}
