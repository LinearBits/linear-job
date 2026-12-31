export const AI_PROVIDER_LABELS = {
  anthropic: 'Claude (Anthropic)',
  openai: 'ChatGPT (OpenAI)',
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  mistral: 'Mistral',
  xai: 'xAI (Grok)',
  ollama: 'Ollama (Local)',
  lmstudio: 'LM Studio (Local)',
  custom: 'Custom OpenAI-Compatible',
} as const;

export type AIProviderId = keyof typeof AI_PROVIDER_LABELS;

export function aiProviderLabel(id: string): string {
  if (id === 'platform') return 'LinearBits AI';
  return Object.hasOwn(AI_PROVIDER_LABELS, id) ? AI_PROVIDER_LABELS[id as AIProviderId] : id;
}
