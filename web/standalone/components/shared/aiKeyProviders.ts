import { useCallback, useEffect, useRef, useState } from 'react';
import type { AIProviderId } from '@/lib/integrations/aiProviderLabels';

export interface AIProviderKeyGuide {
  createKeyUrl: string;
  appName: string;
  steps: readonly [string, string, string];
}

/**
 * Direct "Create API Key / Token" URLs and 3-step onboarding instructions
 * for every supported BYOK provider.
 */
export const AI_PROVIDER_KEY_GUIDES: Record<AIProviderId, AIProviderKeyGuide> = {
  openai: {
    createKeyUrl: 'https://platform.openai.com/api-keys',
    appName: 'OpenAI Platform',
    steps: [
      'Sign in to OpenAI Platform (opens in your API keys tab).',
      'Click "+ Create new secret key", name it "LinearBits", and create.',
      'Copy the sk-… key and paste it below — we verify it automatically.',
    ],
  },
  anthropic: {
    createKeyUrl: 'https://console.anthropic.com/settings/keys',
    appName: 'Anthropic Console',
    steps: [
      'Sign in to Anthropic Console (opens Settings → API Keys).',
      'Click "Create Key", give it a name, and copy the sk-ant-… token.',
      'Paste the key below to verify and activate Claude models.',
    ],
  },
  gemini: {
    createKeyUrl: 'https://aistudio.google.com/app/apikey',
    appName: 'Google AI Studio',
    steps: [
      'Sign in to Google AI Studio (opens the API keys page).',
      'Click "Create API key" and copy the AIza… key.',
      'Paste the key below to verify and activate Gemini models.',
    ],
  },
  deepseek: {
    createKeyUrl: 'https://platform.deepseek.com/api_keys',
    appName: 'DeepSeek Platform',
    steps: [
      'Sign in to DeepSeek Platform (opens API Keys).',
      'Click "Create new API key", name it, and copy the sk-… token.',
      'Paste the key below to verify and activate DeepSeek models.',
    ],
  },
  xai: {
    createKeyUrl: 'https://console.x.ai/team/default/api-keys',
    appName: 'xAI Console',
    steps: [
      'Sign in to the xAI Console (opens API Keys).',
      'Click "Create API key" and copy the xai-… token.',
      'Paste the key below to verify and activate Grok models.',
    ],
  },
  mistral: {
    createKeyUrl: 'https://console.mistral.ai/api-keys',
    appName: 'Mistral Console',
    steps: [
      'Sign in to La Plateforme (Mistral Console) API Keys.',
      'Click "Create new key" and copy the generated token.',
      'Paste the key below to verify and activate Mistral models.',
    ],
  },
  groq: {
    createKeyUrl: 'https://console.groq.com/keys',
    appName: 'GroqCloud Console',
    steps: [
      'Sign in to GroqCloud Console (opens API Keys).',
      'Click "Create API Key", name it, and copy the gsk_… token.',
      'Paste the key below to verify and activate Groq models.',
    ],
  },
  openrouter: {
    createKeyUrl: 'https://openrouter.ai/keys',
    appName: 'OpenRouter',
    steps: [
      'Sign in to OpenRouter (opens Keys).',
      'Click "Create Key", optionally set a credit limit, and copy the sk-or-… token.',
      'Paste the key below to verify and route across OpenRouter models.',
    ],
  },
  ollama: {
    createKeyUrl: 'https://ollama.com/download',
    appName: 'Ollama',
    steps: [
      'Start Ollama locally (for example: ollama serve and ollama pull llama3.2).',
      'Confirm the base URL (default http://localhost:11434) and pick a pulled model.',
      'Leave API key blank unless your reverse proxy requires one, then connect.',
    ],
  },
  lmstudio: {
    createKeyUrl: 'https://lmstudio.ai/',
    appName: 'LM Studio',
    steps: [
      'Open LM Studio and load any chat model in the Developer / Local Server tab.',
      'Start the local server (default http://localhost:1234) and copy the model ID.',
      'Leave API key blank unless auth is enabled, then connect.',
    ],
  },
  custom: {
    createKeyUrl: '',
    appName: 'OpenAI-Compatible Server',
    steps: [
      'Pick a preset (Together, Fireworks, Perplexity, Cerebras) or enter your HTTPS base URL.',
      'Enter the exact model ID served by that endpoint.',
      'Paste the API key (leave blank only for keyless local/self-hosted servers).',
    ],
  },
};

const KEY_PREFIXES: readonly (readonly [string, AIProviderId])[] = [
  ['sk-ant-', 'anthropic'],
  ['sk-or-', 'openrouter'],
  ['AIza', 'gemini'],
  ['xai-', 'xai'],
  ['gsk_', 'groq'],
  ['sk-proj-', 'openai'],
  ['sk-svcacct-', 'openai'],
  ['sk-admin-', 'openai'],
];

/** Trims whitespace, matching surrounding quotes, and an accidental `Bearer ` prefix. */
export function normalizePastedApiKey(raw: string): string {
  let s = raw.trim();
  if (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
  ) {
    s = s.slice(1, -1).trim();
  }
  if (s.length > 7 && s.slice(0, 7).toLowerCase() === 'bearer ') {
    s = s.slice(7).trim();
  }
  return s;
}

/** Infers the provider from a pasted API key prefix when unambiguous. */
export function detectProviderFromKey(raw: string): AIProviderId | null {
  const key = normalizePastedApiKey(raw);
  if (!key) return null;
  return KEY_PREFIXES.find(([prefix]) => key.startsWith(prefix))?.[1] ?? null;
}

/** Lightweight client-side sanity hint before sending a key to the server. */
export function validateKeyFormatHint(provider: AIProviderId, raw: string): string | null {
  const key = normalizePastedApiKey(raw);
  const optional = provider === 'ollama' || provider === 'lmstudio' || provider === 'custom';
  if (!key) return null;
  if (/\s/.test(key)) {
    return 'API keys cannot contain spaces or line breaks.';
  }
  if (!optional && key.length < 12) {
    return 'That looks too short to be a valid API key.';
  }
  const owner = detectProviderFromKey(key);
  if (owner && owner !== provider) {
    return `This looks like a key from ${AI_PROVIDER_KEY_GUIDES[owner].appName}, not ${AI_PROVIDER_KEY_GUIDES[provider].appName}.`;
  }
  return null;
}

/**
 * Opens or focuses a named browser window/tab directly at the provider's
 * Create API Key / Token page so repeat clicks reuse and focus the same tab.
 */
export function openProviderKeyWindow(provider: AIProviderId): Window | null {
  const guide = AI_PROVIDER_KEY_GUIDES[provider];
  if (!guide || !guide.createKeyUrl || typeof window === 'undefined') return null;
  const win = window.open(guide.createKeyUrl, `linearbits_ai_key_${provider}`);
  try {
    // The provider page must not be able to navigate this tab back (reverse tabnabbing).
    if (win) win.opener = null;
    win?.focus();
  } catch {
    // Cross-origin focus may be restricted by browser policy; ignore safely.
  }
  return win;
}

/**
 * The clipboard text when it is a key for `provider`, normalized; otherwise
 * null. A provider whose keys carry a known prefix only accepts that prefix, so
 * a stale key for another provider or an unrelated token is never submitted.
 */
export function apiKeyFromClipboardText(
  raw: string | null | undefined,
  provider: AIProviderId,
): string | null {
  const key = normalizePastedApiKey(raw ?? '');
  if (key.length < 20 || key.length > 400 || /\s/.test(key)) return null;
  const owner = detectProviderFromKey(key);
  if (owner) return owner === provider ? key : null;
  // OpenAI and DeepSeek both accept generic `sk-...` keys, so allow them when
  // no unambiguous prefix (sk-ant-, sk-or-, etc.) matched.
  if (provider === 'openai' || provider === 'deepseek') {
    return key.startsWith('sk-') && /^[A-Za-z0-9._-]+$/.test(key) ? key : null;
  }
  const prefixed = KEY_PREFIXES.some(([, id]) => id === provider);
  return !prefixed && /^[A-Za-z0-9._-]+$/.test(key) ? key : null;
}

/**
 * One-click key flow: `start(provider)` opens the provider's Create API Key
 * page; when the person comes back to this tab, a freshly copied key is read
 * from the clipboard once and handed to `onKey`. Reading can be refused by the
 * browser, so the paste field always stays as the fallback.
 */
export function useProviderKeyFlow(onKey: (key: string, provider: AIProviderId) => void) {
  return useProviderKeyHandoff(onKey).start;
}

/**
 * Where the key hand-off stands: `waiting` after the provider page opened,
 * `returned` when the person came back without a readable key on the
 * clipboard (paste by hand), `blocked` when the browser refused the new tab.
 */
type ProviderKeyHandoffPhase = 'idle' | 'waiting' | 'returned' | 'blocked';

export interface ProviderKeyHandoff {
  phase: ProviderKeyHandoffPhase;
  provider: AIProviderId | null;
  /** Opens the provider's Create API Key page and waits for the person to come back. */
  start: (provider: AIProviderId) => void;
  /** Arms the return check after the page was opened by a plain link (popup fallback). */
  markOpened: (provider: AIProviderId) => void;
  reset: () => void;
}

/** {@link useProviderKeyFlow} plus the hand-off state a stepper UI can show. */
export function useProviderKeyHandoff(
  onKey: (key: string, provider: AIProviderId) => void,
): ProviderKeyHandoff {
  const armed = useRef<AIProviderId | null>(null);
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  const [state, setState] = useState<{
    phase: ProviderKeyHandoffPhase;
    provider: AIProviderId | null;
  }>({ phase: 'idle', provider: null });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const check = () => {
      const provider = armed.current;
      if (!provider || document.visibilityState === 'hidden') return;
      armed.current = null;
      const returned = () => setState({ phase: 'returned', provider });
      const read = navigator.clipboard?.readText?.bind(navigator.clipboard);
      if (!read) {
        returned();
        return;
      }
      read()
        .then((text) => {
          const key = apiKeyFromClipboardText(text, provider);
          if (!key) {
            returned();
            return;
          }
          setState({ phase: 'idle', provider: null });
          onKeyRef.current(key, provider);
        })
        .catch(returned);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  const start = useCallback((provider: AIProviderId) => {
    // A blocked popup never takes focus away, so there is no return to wait for.
    const opened = Boolean(openProviderKeyWindow(provider));
    armed.current = opened ? provider : null;
    setState({ phase: opened ? 'waiting' : 'blocked', provider });
  }, []);

  const markOpened = useCallback((provider: AIProviderId) => {
    armed.current = provider;
    setState({ phase: 'waiting', provider });
  }, []);

  const reset = useCallback(() => {
    armed.current = null;
    setState({ phase: 'idle', provider: null });
  }, []);

  return { ...state, start, markOpened, reset };
}
