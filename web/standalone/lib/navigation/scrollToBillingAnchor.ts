import { publicAppUrl } from '@linearbits/shared/api/config';

export function scrollToBillingAnchor(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const anchor = document.getElementById('billing');
  if (anchor) {
    anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const url = `${publicAppUrl().replace(/\/+$/, '')}/profile#billing`;
  window.location.assign(url);
}
