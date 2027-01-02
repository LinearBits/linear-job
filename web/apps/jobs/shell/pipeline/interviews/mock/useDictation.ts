import { useCallback, useEffect, useRef, useState } from 'react';
import { policyAllows } from '@linearbits/shared/browser/permissionsPolicy';

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}

interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}

interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERROR_COPY: Record<string, string> = {
  'not-allowed': 'Microphone access is blocked. Allow it in your browser to dictate.',
  'service-not-allowed': 'Microphone access is blocked. Allow it in your browser to dictate.',
  'no-speech': 'No speech heard. Try again closer to the microphone.',
  'audio-capture': 'No microphone found.',
  network: 'Dictation needs a network connection.',
};

/**
 * Browser speech-to-text for typing an answer by voice. Final phrases are
 * passed to `onText` as they settle; nothing leaves the browser except what the
 * browser's own speech service does. Unsupported browsers report `supported:
 * false` and the caller hides the control.
 */
export function useDictation(onText: (text: string) => void): {
  supported: boolean;
  listening: boolean;
  interim: string;
  error: string | null;
  start: () => void;
  stop: () => void;
} {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const supported = recognitionCtor() !== null && policyAllows('microphone');

  const stop = useCallback(() => {
    recRef.current?.stop();
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || recRef.current) return;
    setError(null);
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
    rec.onresult = (event) => {
      let pending = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result?.[0]?.transcript;
        if (!text) continue;
        if (result.isFinal) onTextRef.current(text.trim());
        else pending += text;
      }
      setInterim(pending);
    };
    rec.onerror = (event) => {
      setError(ERROR_COPY[event.error] ?? 'Dictation stopped. Try again.');
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
      setInterim('');
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      recRef.current = null;
      setError('Dictation could not start. Try again.');
    }
  }, []);

  useEffect(
    () => () => {
      const rec = recRef.current;
      if (!rec) return;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      recRef.current = null;
      try {
        rec.stop();
      } catch {
        // Already stopped.
      }
    },
    [],
  );

  return { supported, listening, interim, error, start, stop };
}
