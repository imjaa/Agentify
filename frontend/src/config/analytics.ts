/**
 * BarrierX Analytics — Frontend Helper
 *
 * Wraps the global `window.trackEvent` exposed by the BarrierX tracker.js
 * so frontend code can send custom events with type safety.
 *
 * Usage:
 *   import { trackEvent } from '@/config/analytics';
 *   trackEvent('custom', { action: 'agent_run_started', ... });
 *
 * If the tracker hasn't loaded yet (or is blocked), calls are silently
 * dropped — analytics must never break the product.
 */

declare global {
  interface Window {
    trackEvent?: (eventType: string, properties?: Record<string, unknown>) => void;
  }
}

type EventType = 'page_view' | 'click' | 'custom' | 'error' | 'scroll';

/**
 * Send an analytics event via the BarrierX tracker.
 * Safe to call at any time — no-ops if the tracker isn't available.
 */
export function trackEvent(
  eventType: EventType,
  properties?: Record<string, unknown>,
): void {
  try {
    window.trackEvent?.(eventType, properties);
  } catch {
    // Silently drop — analytics must never break the product
  }
}

/**
 * Convenience: track a custom product action.
 * Automatically sets event_type = "custom" and merges extra properties.
 *
 * Example:
 *   trackAction('agent_run_started', { workflowId: '...', tenant: 'acme' });
 */
export function trackAction(
  action: string,
  properties?: Record<string, unknown>,
): void {
  trackEvent('custom', { action, ...properties });
}
