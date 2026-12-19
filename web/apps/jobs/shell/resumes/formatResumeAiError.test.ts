import { describe, expect, it } from 'vitest';

import { formatResumeAiError, isOpenAIKeyError, isUpgradeError } from './formatResumeAiError';

const KEY_REMEDIATION =
  'Connect your own LLM provider (Claude, ChatGPT, Gemini, DeepSeek, Ollama, or custom endpoint) to use AI here. Manual editing still works.';

describe('isOpenAIKeyError', () => {
  it.each([
    'Missing OpenAI API key',
    'Please set your OpenAI API key in Settings → Profile',
    'error: OPENAI_API_KEY is not configured',
    'Invalid api key provided',
    'AI is not configured. Connect a provider in Profile integrations.',
    KEY_REMEDIATION,
    '401 Unauthorized',
    'Request failed: unauthorized',
  ])('classifies genuine key/auth failures as key errors: %s', (message) => {
    expect(isOpenAIKeyError(message)).toBe(true);
  });

  it.each([
    'openai request failed: 502',
    'openai rate limit exceeded',
    'OpenAI service is temporarily unavailable',
    'network timeout talking to openai',
    '',
  ])('does not treat a generic OpenAI failure as a key error: %s', (message) => {
    expect(isOpenAIKeyError(message)).toBe(false);
  });
});

describe('isUpgradeError', () => {
  it('detects upgrade/billing failures', () => {
    expect(isUpgradeError('Upgrade required to continue')).toBe(true);
    expect(isUpgradeError('402 Payment Required')).toBe(true);
  });

  it('ignores unrelated failures', () => {
    expect(isUpgradeError('openai request failed: 502')).toBe(false);
    expect(isUpgradeError('Missing OpenAI API key')).toBe(false);
  });
});

describe('formatResumeAiError', () => {
  it('returns key-setup remediation for genuine key/auth errors', () => {
    expect(formatResumeAiError('Missing OpenAI API key')).toBe(KEY_REMEDIATION);
    expect(formatResumeAiError('401 Unauthorized')).toBe(KEY_REMEDIATION);
    expect(formatResumeAiError('Invalid api key provided')).toBe(KEY_REMEDIATION);
  });

  it('passes a generic OpenAI service failure through verbatim', () => {
    const message = 'openai request failed: 502';
    expect(formatResumeAiError(message)).toBe(message);
    // And it must not be misrouted to the key-setup remediation.
    expect(formatResumeAiError(message)).not.toBe(KEY_REMEDIATION);
  });

  it('prefers the upgrade message over other classifications', () => {
    expect(formatResumeAiError('Upgrade required')).toBe('Upgrade to Pro for AI résumé tools.');
  });

  it('returns unrecognized errors unchanged', () => {
    const message = 'Something unexpected went wrong.';
    expect(formatResumeAiError(message)).toBe(message);
  });
});
