import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  getResumeAiRoute,
  getResumeVectorStatus,
  syncResumeVectors,
  type ResumeAiRoute,
  type ResumeVectorStatus,
} from '../data/resumesApi';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';
import { resetAiResumeAccessCache } from '../useAiResumeAccess';

const NO_ROUTE: ResumeAiRoute = {
  available: false,
  source: 'none',
  provider: '',
  model: '',
  staff: false,
};

// One read per account per tab; `refresh` asks again after the user adds a key.
const routeByAccount = new Map<string, Promise<ResumeAiRoute | null>>();

/** The account's AI route; null when the read failed (unknown: the server decides). */
function readRoute(account: string, force = false): Promise<ResumeAiRoute | null> {
  let pending = force ? undefined : routeByAccount.get(account);
  if (!pending) {
    const request: Promise<ResumeAiRoute | null> =
      account === 'guest'
        ? Promise.resolve(NO_ROUTE)
        : getResumeAiRoute()
            .then((res) => (res.ok && res.data ? { ...NO_ROUTE, ...res.data } : null))
            .catch(() => null);
    routeByAccount.set(account, request);
    // A failed read is not an answer: the next mount or tab return asks again,
    // instead of showing "Add AI key" to someone who has AI.
    void request.then((value) => {
      if (value === null && routeByAccount.get(account) === request) {
        routeByAccount.delete(account);
      }
    });
    pending = request;
  }
  return pending;
}

/**
 * Which AI runs the studio: the viewer's own key, the platform's (staff only),
 * or none — the chip in the command bar and the "Add your key" prompts.
 */
export function useResumeAiRoute({ enabled = true, fresh = false } = {}): {
  loading: boolean;
  route: ResumeAiRoute | null;
  refresh: () => void;
} {
  const auth = useAuthOptional();
  const account = auth?.isAnonymous || !auth?.userId ? 'guest' : auth.userId;
  // Tagged with its account, so another account's route never shows.
  const [read, setRead] = useState<{ account: string; route: ResumeAiRoute | null }>();
  const [nonce, setNonce] = useState(0);

  // An informational indicator can keep the last known route during an outage.
  // File import requires a fresh, successful check.
  useEffect(() => {
    let alive = true;
    if (!enabled) {
      setRead(undefined);
      return;
    }
    void readRoute(account, fresh || nonce > 0).then((route) => {
      if (!alive) return;
      setRead((prev) =>
        !fresh && route === null && prev?.account === account ? prev : { account, route },
      );
    });
    return () => {
      alive = false;
    };
  }, [account, nonce, enabled, fresh]);

  const refresh = useCallback(() => {
    resetAiResumeAccessCache();
    setNonce((n) => n + 1);
  }, []);

  // A key may be added in Settings, the global connect dialog, or another tab.
  useEffect(() => {
    if (!enabled || account === 'guest') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const onProviderChanged = () => {
      routeByAccount.delete(account);
      refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('linearbits:ai-provider-changed', onProviderChanged);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('linearbits:ai-provider-changed', onProviderChanged);
    };
  }, [account, refresh, enabled]);
  return {
    route: read?.account === account ? read.route : null,
    loading: read?.account !== account,
    refresh,
  };
}

/**
 * The résumé's chunk index in the vector store. Re-read after each save (the
 * server re-indexes on save); `reindex` forces a rebuild.
 */
export function useVectorIndex(
  resumeId: string,
  enabled: boolean,
  revision: string,
): {
  status: ResumeVectorStatus | null;
  syncing: boolean;
  reindex: () => Promise<boolean>;
} {
  const [read, setRead] = useState<{ resumeId: string; status: ResumeVectorStatus } | null>(null);
  const [rebuilding, setRebuilding] = useState<{ resumeId: string; request: number } | null>(null);
  const requestRef = useRef(0);

  useEffect(() => {
    const request = ++requestRef.current;
    if (!enabled) {
      setRead(null);
      setRebuilding(null);
      return;
    }
    void getResumeVectorStatus(resumeId)
      .then((res) => {
        if (request === requestRef.current && res.ok && res.data) {
          setRead({ resumeId, status: res.data });
        }
      })
      .catch(() => undefined);
  }, [enabled, resumeId, revision]);

  const reindex = useCallback(async () => {
    if (!enabled) return false;
    const request = ++requestRef.current;
    setRebuilding({ resumeId, request });
    try {
      const res = await syncResumeVectors(resumeId);
      if (request !== requestRef.current) return false;
      if (res.ok && res.data) setRead({ resumeId, status: res.data });
      return res.ok;
    } catch {
      return false;
    } finally {
      setRebuilding((active) => (active?.request === request ? null : active));
    }
  }, [enabled, resumeId]);

  return {
    status: enabled && read?.resumeId === resumeId ? read.status : null,
    syncing: enabled && rebuilding?.resumeId === resumeId,
    reindex,
  };
}

const AUTOSAVE_KEY = 'jobs.resume.autosave.v1';

function readAutosave(): boolean {
  try {
    return window.localStorage.getItem(AUTOSAVE_KEY) !== 'off';
  } catch {
    return true;
  }
}

/**
 * Saves a dirty résumé `delayMs` after the last edit while autosave is on
 * (on by default; the choice is remembered on this device).
 */
const MAX_AUTOSAVE_ATTEMPTS = 3;

export function useAutosave({
  enabled,
  dirty,
  busy,
  revision,
  save,
  delayMs = 1500,
}: {
  enabled: boolean;
  dirty: boolean;
  busy: boolean;
  /** Changes on every edit (the serialized draft), restarting the timer. */
  revision: unknown;
  save: () => void;
  delayMs?: number;
}): { autosave: boolean; setAutosave: (on: boolean) => void } {
  const [autosave, setAutosaveState] = useState(readAutosave);
  const saveRef = useRef(save);
  saveRef.current = save;
  // Attempts for the current revision: each retry waits twice as long, and
  // after a few the timer stops until the next edit, so a failing save (or a
  // server that keeps answering with different text) cannot loop.
  const attemptsRef = useRef<{ revision: unknown; count: number }>({ revision, count: 0 });

  const setAutosave = useCallback((on: boolean) => {
    setAutosaveState(on);
    try {
      window.localStorage.setItem(AUTOSAVE_KEY, on ? 'on' : 'off');
    } catch {
      // The toggle still applies to this tab.
    }
  }, []);

  useEffect(() => {
    // A clean editor means the last save went through: the next edit starts
    // with a fresh set of attempts.
    if (!dirty) attemptsRef.current = { revision, count: 0 };
    if (!enabled || !autosave || !dirty || busy) return;
    if (!Object.is(attemptsRef.current.revision, revision)) {
      attemptsRef.current = { revision, count: 0 };
    }
    const attempts = attemptsRef.current.count;
    if (attempts >= MAX_AUTOSAVE_ATTEMPTS) return;
    // Mid-field, wait for a longer pause: saving tidies names and dates, and a
    // trailing space vanishing under the caret reads as a bug.
    const base = isTypingTarget(document.activeElement) ? Math.max(delayMs, 4000) : delayMs;
    const timer = window.setTimeout(
      () => {
        attemptsRef.current.count += 1;
        saveRef.current();
      },
      base * 2 ** attempts,
    );
    return () => window.clearTimeout(timer);
  }, [autosave, busy, delayMs, dirty, enabled, revision]);

  return { autosave, setAutosave };
}

/** Reads text aloud with the browser's speech synthesis; null when unsupported. */
export function useReadAloud(): {
  supported: boolean;
  speaking: boolean;
  speak: (text: string) => void;
  stop: () => void;
} {
  const supported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function';
  const [speaking, setSpeaking] = useState(false);

  const stop = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [supported]);

  const speak = useCallback(
    (text: string) => {
      if (!supported || !text.trim()) return;
      window.speechSynthesis.cancel();
      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.rate = 1.02;
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis.speak(utterance);
    },
    [supported],
  );

  useEffect(
    () => () => {
      if (supported) window.speechSynthesis.cancel();
    },
    [supported],
  );

  return { supported, speaking, speak, stop };
}
