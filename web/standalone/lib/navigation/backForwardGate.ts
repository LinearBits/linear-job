const TRAVERSE_EVENT = 'linearbits:back-forward';

export function installBackForwardGate(): () => void {
  const onPopState = (event: PopStateEvent) => {
    const ask = new Event(TRAVERSE_EVENT, { cancelable: true });
    window.dispatchEvent(ask);
    if (ask.defaultPrevented) {
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener('popstate', onPopState);
  return () => window.removeEventListener('popstate', onPopState);
}

export function onBackForward(hold: () => boolean): () => void {
  const onTraverse = (event: Event) => {
    if (hold()) event.preventDefault();
  };
  window.addEventListener(TRAVERSE_EVENT, onTraverse);
  return () => window.removeEventListener(TRAVERSE_EVENT, onTraverse);
}
