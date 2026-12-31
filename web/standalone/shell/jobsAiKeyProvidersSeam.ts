/**
 * Host seam for AI provider key-guide helpers and handoff instructions.
 * Used by Jobs key dialogs without pulling in `AiProvidersPanel`.
 */
export { ProviderKeyHandoffSteps } from '../components/shared/ProviderKeyHandoffSteps';
export {
  AI_PROVIDER_KEY_GUIDES,
  detectProviderFromKey,
  normalizePastedApiKey,
  useProviderKeyHandoff,
  validateKeyFormatHint,
} from '../components/shared/aiKeyProviders';
