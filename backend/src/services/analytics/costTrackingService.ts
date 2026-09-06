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
import {
  ELEVENLABS_PRICE_PER_MINUTE,
  TWILIO_PRICE_PER_SMS,
} from '../../config/pricing';

// ============================================
// TYPES
// ============================================

export interface CostEventContext {
  /** BarrierX tenant slug (from JWT or dynamic variables) */
  tenantId?: string;
  /**
   * BarrierX user UUID only — never AgentX DB `users.id`.
   * Build via resolveAnalyticsIdentity() / analyticsCtxFromUser() when from JWT.
   */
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
 * Successful sends bill TWILIO_PRICE_PER_SMS.
 * Failed sends still emit an event (success: false) with cost_usd: 0
 * so Issues / Logs see the failure without inflating spend.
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
    cost_usd: args.success ? TWILIO_PRICE_PER_SMS : 0,
    duration_ms: 0,
    tenant_id: args.ctx?.tenantId,
    user_id: args.ctx?.userId,
    task_name: args.ctx?.taskName || 'sms_notification',
    ...(args.error ? { error: args.error } : {}),
  });
}
