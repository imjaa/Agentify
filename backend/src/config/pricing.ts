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
 * Always returns a number so LLM events always include `cost_usd`.
 * Unknown models fall back to deepseek-chat list prices.
 */
export function estimateDeepSeekCost(
  modelName: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const pricing =
    DEEPSEEK_PRICING[modelName] ?? DEEPSEEK_PRICING['deepseek-chat'];
  const cost =
    (inputTokens * pricing.inputPer1M + outputTokens * pricing.outputPer1M) /
    1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000; // 6 decimal precision
}
