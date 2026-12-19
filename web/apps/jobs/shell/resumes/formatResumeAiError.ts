/** Maps provider and billing errors to a user-friendly message. */
export function formatResumeAiError(error: string): string {
  if (isUpgradeError(error)) {
    return 'Upgrade to Pro for AI résumé tools.';
  }
  if (isOpenAIKeyError(error)) {
    return 'Connect your own LLM provider (Claude, ChatGPT, Gemini, DeepSeek, Ollama, or custom endpoint) to use AI here. Manual editing still works.';
  }
  return error;
}

export function isOpenAIKeyError(error: string): boolean {
  const lower = error.toLowerCase();
  // Only treat genuine missing-key / auth failures as key errors — a generic
  // OpenAI service or rate-limit failure should not point the user at Settings.
  return (
    error.includes('OpenAI API key') ||
    error.includes('Settings → Profile') ||
    lower.includes('openai_api_key') ||
    lower.includes('api key') ||
    lower.includes('ai is not configured') ||
    lower.includes('own provider key') ||
    lower.includes('connect your own llm provider') ||
    lower.includes('provider not configured') ||
    lower.includes('connect an ai provider in profile integrations') ||
    lower.includes('401') ||
    lower.includes('unauthorized')
  );
}

export function isUpgradeError(error: string): boolean {
  const lower = error.toLowerCase();
  return lower.includes('upgrade required') || lower.includes('payment required');
}
