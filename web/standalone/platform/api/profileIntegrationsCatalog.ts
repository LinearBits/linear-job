import { AI_PROVIDER_LABELS, type AIProviderId } from '@/lib/integrations/aiProviderLabels';

export type StorageProviderId = 'google_drive' | 'onedrive' | 'dropbox' | 's3';

type AIProviderCategory = 'cloud' | 'local' | 'custom';

export interface AIProviderDefinition {
  id: AIProviderId;
  label: string;
  category?: AIProviderCategory;
  defaultModel: string;
  suggestedModels?: string[];
  keyPlaceholder: string;
  keyPrefixes?: string[];
  requiresKey?: boolean;
  requiresBaseUrl?: boolean;
  defaultBaseUrl?: string;
  createKeyUrl?: string;
  description: string;
}

export interface CustomEndpointPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels?: string[];
  createKeyUrl?: string;
  description: string;
}

export function isKeyOptionalProvider(provider: AIProviderId): boolean {
  return provider === 'ollama' || provider === 'lmstudio' || provider === 'custom';
}

export function isCustomEndpointProvider(provider: AIProviderId): boolean {
  return provider === 'ollama' || provider === 'lmstudio' || provider === 'custom';
}

export interface StorageProviderDefinition {
  id: StorageProviderId;
  label: string;
  authKind: 'oauth' | 's3';
  description: string;
  available: boolean;
}

export interface OpenAIIntegrationStatus {
  configured: boolean;
  hint?: string;
}

export interface AIProviderIntegrationStatus extends OpenAIIntegrationStatus {
  provider: AIProviderId;
  hasKey?: boolean;
  model: string;
  baseUrl?: string;
  label?: string;
  active: boolean;
  updatedAt?: string;
}

export interface StorageIntegrationStatus {
  provider: StorageProviderId;
  configured: boolean;
  authKind: 'oauth' | 's3';
  active: boolean;
  hint?: string;
  accountLabel?: string;
  config?: { endpoint?: string; region?: string; bucket?: string; prefix?: string };
  scopes?: string[];
  tokenExpiresAt?: string;
  updatedAt?: string;
}

export const AI_PROVIDER_CATALOG: readonly [AIProviderDefinition, ...AIProviderDefinition[]] = [
  {
    id: 'anthropic',
    label: AI_PROVIDER_LABELS.anthropic,
    category: 'cloud',
    defaultModel: 'claude-sonnet-4-6',
    suggestedModels: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5-20251001'],
    keyPlaceholder: 'sk-ant-…',
    keyPrefixes: ['sk-ant-'],
    requiresKey: true,
    createKeyUrl: 'https://console.anthropic.com/settings/keys',
    description: 'Claude models via Anthropic’s native Messages API with prompt caching.',
  },
  {
    id: 'openai',
    label: AI_PROVIDER_LABELS.openai,
    category: 'cloud',
    defaultModel: 'gpt-4o',
    suggestedModels: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'o4-mini'],
    keyPlaceholder: 'sk-proj-…',
    keyPrefixes: ['sk-proj-', 'sk-'],
    requiresKey: true,
    createKeyUrl: 'https://platform.openai.com/api-keys',
    description: 'OpenAI chat, strict JSON schema, prompt caching, and embeddings.',
  },
  {
    id: 'gemini',
    label: AI_PROVIDER_LABELS.gemini,
    category: 'cloud',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    keyPlaceholder: 'AIza…',
    keyPrefixes: ['AIza'],
    requiresKey: true,
    createKeyUrl: 'https://aistudio.google.com/app/apikey',
    description: 'Gemini models through Google’s OpenAI-compatible API.',
  },
  {
    id: 'deepseek',
    label: AI_PROVIDER_LABELS.deepseek,
    category: 'cloud',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-…',
    keyPrefixes: ['sk-'],
    requiresKey: true,
    createKeyUrl: 'https://platform.deepseek.com/api_keys',
    description: 'Cost-effective DeepSeek models via OpenAI-compatible API.',
  },
  {
    id: 'openrouter',
    label: AI_PROVIDER_LABELS.openrouter,
    category: 'cloud',
    defaultModel: 'openai/gpt-4o-mini',
    suggestedModels: [
      'anthropic/claude-sonnet-4',
      'openai/gpt-4o-mini',
      'google/gemini-2.5-flash',
      'deepseek/deepseek-chat',
    ],
    keyPlaceholder: 'sk-or-…',
    keyPrefixes: ['sk-or-'],
    requiresKey: true,
    createKeyUrl: 'https://openrouter.ai/keys',
    description: 'One key for Claude, GPT, Gemini, Llama, DeepSeek, and 100+ models.',
  },
  {
    id: 'groq',
    label: AI_PROVIDER_LABELS.groq,
    category: 'cloud',
    defaultModel: 'llama-3.3-70b-versatile',
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b'],
    keyPlaceholder: 'gsk_…',
    keyPrefixes: ['gsk_'],
    requiresKey: true,
    createKeyUrl: 'https://console.groq.com/keys',
    description: 'Ultra-fast open-weight models through GroqCloud.',
  },
  {
    id: 'mistral',
    label: AI_PROVIDER_LABELS.mistral,
    category: 'cloud',
    defaultModel: 'mistral-small-latest',
    suggestedModels: ['mistral-small-latest', 'mistral-large-latest'],
    keyPlaceholder: 'API key',
    requiresKey: true,
    createKeyUrl: 'https://console.mistral.ai/api-keys',
    description: 'Mistral chat-completion models.',
  },
  {
    id: 'xai',
    label: AI_PROVIDER_LABELS.xai,
    category: 'cloud',
    defaultModel: 'grok-3-mini',
    suggestedModels: ['grok-3-mini', 'grok-3'],
    keyPlaceholder: 'xai-…',
    keyPrefixes: ['xai-'],
    requiresKey: true,
    createKeyUrl: 'https://console.x.ai',
    description: 'Grok chat-completion models.',
  },
  {
    id: 'ollama',
    label: AI_PROVIDER_LABELS.ollama,
    category: 'local',
    defaultModel: 'llama3.2',
    suggestedModels: ['llama3.2', 'qwen2.5:14b', 'mistral', 'gemma3'],
    keyPlaceholder: 'Optional (usually blank)',
    requiresKey: false,
    requiresBaseUrl: true,
    defaultBaseUrl: 'http://localhost:11434',
    description: 'Run open models locally or on your self-hosted server via Ollama.',
  },
  {
    id: 'lmstudio',
    label: AI_PROVIDER_LABELS.lmstudio,
    category: 'local',
    defaultModel: 'local-model',
    suggestedModels: ['local-model'],
    keyPlaceholder: 'Optional (usually blank)',
    requiresKey: false,
    requiresBaseUrl: true,
    defaultBaseUrl: 'http://localhost:1234',
    description: 'Connect to a local LM Studio server with OpenAI-compatible API.',
  },
  {
    id: 'custom',
    label: AI_PROVIDER_LABELS.custom,
    category: 'custom',
    defaultModel: 'default',
    keyPlaceholder: 'API key (optional for local)',
    requiresKey: false,
    requiresBaseUrl: true,
    description: 'Together, Fireworks, Perplexity, Azure, vLLM, or any OpenAI-compatible endpoint.',
  },
];

export const DEFAULT_CUSTOM_ENDPOINT_PRESETS: readonly CustomEndpointPreset[] = [
  {
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    suggestedModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'deepseek-ai/DeepSeek-V3'],
    createKeyUrl: 'https://api.together.ai/settings/api-keys',
    description: 'Fast hosted open-weight models.',
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    createKeyUrl: 'https://fireworks.ai/account/api-keys',
    description: 'Low-latency open model inference.',
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    baseUrl: 'https://api.perplexity.ai',
    defaultModel: 'sonar',
    suggestedModels: ['sonar', 'sonar-pro'],
    createKeyUrl: 'https://www.perplexity.ai/settings/api',
    description: 'Perplexity Sonar chat API.',
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    defaultModel: 'llama3.3-70b',
    createKeyUrl: 'https://cloud.cerebras.ai/',
    description: 'Ultra-fast wafer-scale inference.',
  },
];

/** `available` is false until the server catalog says the provider is configured. */
export const STORAGE_PROVIDER_CATALOG: readonly [
  StorageProviderDefinition,
  ...StorageProviderDefinition[],
] = [
  {
    id: 'google_drive',
    label: 'Google Drive',
    authKind: 'oauth',
    description: 'Save exports to files created by LinearBits in Google Drive.',
    available: false,
  },
  {
    id: 'onedrive',
    label: 'Microsoft OneDrive',
    authKind: 'oauth',
    description: 'Save exports to a LinearBits app folder in OneDrive.',
    available: false,
  },
  {
    id: 'dropbox',
    label: 'Dropbox',
    authKind: 'oauth',
    description: 'Save exports to a LinearBits app folder in Dropbox.',
    available: false,
  },
  {
    id: 's3',
    label: 'S3-compatible',
    authKind: 's3',
    description: 'Save exports to a private HTTPS S3-compatible bucket.',
    available: false,
  },
];
