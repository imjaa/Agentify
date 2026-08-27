/**
 * Cost Tracking Service
 *
 * Shared helper for emitting third-party platform cost events to
 * BarrierX Analytics. Uses `type: "llm"` per the BarrierX guide
 * (there is no separate cost event type).
 *
 * For non-token costs:
 *   - prompt_tokens / completion_tokens / total_tokens = 0
 *   - cost_usd = the USD amount
 *   - integration_name = stable service identifier
 *   - source = "agentx", runtime = "agentx"
 */

import { trackEvent } from './barrierxAnalyticsClient';

// ============================================
// PRICING TABLE
// ============================================

/**
 * ElevenLabs Conversational AI pricing (USD per minute).
 * Update these when the plan changes. The webhook handler
 * uses these to estimate cost from call duration.
 */
export const ELEVENLABS_PRICE_PER_MINUTE =
  parseFloat(process.env.ELEVENLABS_PRICE_PER_MINUTE || '0.08');

/**
 * Twilio SMS pricing (USD per message).
 */
export const TWILIO_PRICE_PER_SMS =
  parseFloat(process.env.TWILIO_PRICE_PER_SMS || '0.0079');

// ============================================
// TYPES
// ============================================

export interface CostEventContext {
  /** BarrierX tenant slug (from JWT or dynamic variables) */
  tenantId?: string;
  /** BarrierX user UUID */
  userId?: string;
  /** Short label for what triggered the cost (e.g. "pre_call", "sms_reminder") */
  taskName?: string;
  /** Unique identifier for correlating related events */
  runId?: string;
}

// ============================================
// HELPERS
// ============================================

/**
 * Emit a cost event for an ElevenLabs conversational AI call.
 *
 * @param durationSeconds - Call duration in seconds (from webhook metadata)
 * @param success         - Whether the call was successful
 * @param ctx             - Tenant/user/task context
 * @param extra           - Optional extra fields (error, conversation_id, etc.)
 */
export function trackElevenLabsCost(args: {
  durationSeconds: number;
  success: boolean;
  ctx?: CostEventContext;
  error?: { name: string; message: string };
  conversationId?: string;
  callType?: string;
}): void {
  const costUsd = (args.durationSeconds / 60) * ELEVENLABS_PRICE_PER_MINUTE;

  trackEvent({
    type: 'llm',
    timestamp: new Date().toISOString(),
    integration_name: 'elevenlabs',
    model: 'elevenlabs-convai',
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    success: args.success,
    source: 'agentx',
    runtime: 'agentx',
    cost_usd: Math.round(costUsd * 1_000_000) / 1_000_000, // 6 decimal precision
    duration_ms: args.durationSeconds * 1000,
    tenant_id: args.ctx?.tenantId,
    user_id: args.ctx?.userId,
    task_name: args.ctx?.taskName || args.callType || 'voice_call',
    run_id: args.ctx?.runId || args.conversationId,
    ...(args.error ? { error: args.error } : {}),
  });
}

/**
 * Emit a cost event for an outbound SMS via Twilio.
 *
 * @param ctx - Tenant/user/task context
 */
export function trackTwilioSmsCost(args: {
  success: boolean;
  ctx?: CostEventContext;
  error?: { name: string; message: string };
}): void {
  trackEvent({
    type: 'llm',
    timestamp: new Date().toISOString(),
    integration_name: 'twilio',
    model: 'twilio-sms',
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    success: args.success,
    source: 'agentx',
    runtime: 'agentx',
    cost_usd: TWILIO_PRICE_PER_SMS,
    duration_ms: 0,
    tenant_id: args.ctx?.tenantId,
    user_id: args.ctx?.userId,
    task_name: args.ctx?.taskName || 'sms_notification',
    ...(args.error ? { error: args.error } : {}),
  });
}
