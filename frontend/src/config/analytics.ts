/**
 * BarrierX Analytics — Frontend Helper
 *
 * Wraps the global `window.trackEvent` exposed by the BarrierX tracker.js
 * so frontend code can send custom events with type safety.
 *
 * After login, AuthContext calls `setAnalyticsIdentity` with:
 *   - tenantId = BarrierX tenant slug
 *   - userId   = BarrierX user UUID (never AgentX DB id)
 *
 * The server ingest proxy still overwrites identity from the JWT — this
 * pre-stamp improves tracker session quality and client-side attribution.
 *
 * If the tracker hasn't loaded yet (or is blocked), calls are silently
 * dropped — analytics must never break the product.
 */

export interface BarrierXAnalyticsConfig {
  endpoint?: string;
  secret?: string;
  /** BarrierX tenant slug */
  tenantId?: string;
  /** BarrierX user UUID */
  userId?: string;
}

declare global {
  interface Window {
    __analytics?: BarrierXAnalyticsConfig;
    trackEvent?: (eventType: string, properties?: Record<string, unknown>) => void;
  }
}

type EventType = 'page_view' | 'click' | 'custom' | 'error' | 'scroll';

const PUBLIC_INGEST_SECRET = 'public-frontend';

/**
 * Ensure `window.__analytics` exists with same-origin endpoint + dummy secret.
 * Safe to call before or after tracker.js loads.
 */
export function ensureAnalyticsBootstrap(): void {
  const existing = window.__analytics ?? {};
  window.__analytics = {
    ...existing,
    endpoint: existing.endpoint || window.location.origin,
    secret: existing.secret || PUBLIC_INGEST_SECRET,
  };
}

/**
 * Stamp authenticated identity onto the tracker config.
 * userId must be the BarrierX UUID — never AgentX `users.id`.
 */
export function setAnalyticsIdentity(identity: {
  tenantId: string;
  userId?: string;
}): void {
  ensureAnalyticsBootstrap();
  window.__analytics!.tenantId = identity.tenantId;
  if (identity.userId) {
    window.__analytics!.userId = identity.userId;
  } else {
    delete window.__analytics!.userId;
  }
}

/**
 * Clear tenant/user after logout so subsequent tracker events are anonymous
 * until the next authenticated session (proxy will 401 without a cookie).
 */
export function clearAnalyticsIdentity(): void {
  if (!window.__analytics) return;
  delete window.__analytics.tenantId;
  delete window.__analytics.userId;
}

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
 * Stamps `product: "agentx"` (server proxy also stamps this).
 *
 * Example:
 *   trackAction('agent_run_started', { workflowId: '...', tenant: 'acme' });
 */
export function trackAction(
  action: string,
  properties?: Record<string, unknown>,
): void {
  trackEvent('custom', { action, product: 'agentx', ...properties });
}
