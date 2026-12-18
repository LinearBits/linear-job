import { useEffect, useState } from 'react';
import { listEventTypes, type CalendlyEventType } from '@/platform/api/calendlyApi';

type LinksState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; links: CalendlyEventType[] };

export function useBookingLinks() {
  const [state, setState] = useState<LinksState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    void listEventTypes()
      .catch(() => null)
      .then((types) => {
        if (!alive) return;
        if (!types) {
          setState({ status: 'error' });
          return;
        }
        const links = types.filter(
          (type) => type.status === 'active' && type.linkEnabled && type.publicToken?.trim(),
        );
        setState({ status: 'ready', links });
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  function retry() {
    setState({ status: 'loading' });
    setAttempt((current) => current + 1);
  }

  return { state, retry };
}
