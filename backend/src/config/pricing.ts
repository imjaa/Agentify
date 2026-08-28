/**
 * Centralized pricing table for BarrierX analytics cost events.
 *
 * Every value can be overridden via environment variables so the team can
 * update prices without a code change. Defaults reflect published list
 * prices as of August 2026.
 */

// ============================================
// DeepSeek LLM pricing (USD per 1M tokens)
// ============================================

export interface ModelPricing {
  inputPer1M: number;
  outputPer1M: number;
}

const envFloat = (key: string, fallback: number): number => {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const DEEPSEEK_PRICING: Record<string, ModelPricing> = {
  'deepseek-chat': {
    inputPer1M: envFloat('DEEPSEEK_CHAT_PRICE_PER_1M_INPUT', 0.14),
    outputPer1M: envFloat('DEEPSEEK_CHAT_PRICE_PER_1M_OUTPUT', 0.28),
  },
  'deepseek-reasoner': {
    inputPer1M: envFloat('DEEPSEEK_REASONER_PRICE_PER_1M_INPUT', 0.55),
    outputPer1M: envFloat('DEEPSEEK_REASONER_PRICE_PER_1M_OUTPUT', 2.19),
  },
};

// ============================================
// ElevenLabs Conversational AI pricing
// ============================================

/** USD per minute of voice call */
export const ELEVENLABS_PRICE_PER_MINUTE =
  envFloat('ELEVENLABS_PRICE_PER_MINUTE', 0.08);

// ============================================
// Twilio SMS pricing
// ============================================

/** USD per SMS message */
export const TWILIO_PRICE_PER_SMS =
  envFloat('TWILIO_PRICE_PER_SMS', 0.0079);

// ============================================
// Helpers
// ============================================

/**
 * Estimate cost for a DeepSeek model call.
 * Returns undefined when the model is not in the pricing table.
 */
export function estimateDeepSeekCost(
  modelName: string,
  inputTokens: number,
  outputTokens: number,
): number | undefined {
  const pricing = DEEPSEEK_PRICING[modelName];
  if (!pricing) return undefined;
  return (
    (inputTokens * pricing.inputPer1M + outputTokens * pricing.outputPer1M) /
    1_000_000
  );
}
