/**
 * BarrierX Analytics – API Request Middleware
 *
 * Captures every completed request and sends a `type: "api"` event to
 * BarrierX Analytics via the shared fire-and-forget client.
 *
 * Mount BEFORE all routes in app.ts so res.on('finish') fires for every handler.
 */

import { Request, Response, NextFunction } from 'express';
import { trackEvent } from '../services/analytics/barrierxAnalyticsClient';
import { resolveAnalyticsIdentity } from '../services/analytics/analyticsIdentity';
import { config } from '../config/env';

// ── Routes to skip (never send analytics for these) ──────────────────

const SKIP_PATHS = ['/api/health', '/api/billing/webhook', '/api/ingest'];

// ── Middleware ────────────────────────────────────────────────────────

export function barrierxAnalyticsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  // Fast-exit when analytics is off.
  if (!config.barrierxAnalytics.enabled) {
    return next();
  }

  const pathname = req.baseUrl + (req.route?.path || req.path || '');

  // Skip health checks, Stripe webhook, etc.
  if (SKIP_PATHS.some((p) => pathname.startsWith(p))) {
    return next();
  }

  const start = Date.now();

  res.on('finish', () => {
    try {
      const durationMs = Date.now() - start;
      const statusCode = res.statusCode;

      // Resolve client IP – prefer X-Forwarded-For behind a reverse proxy,
      // fall back to req.ip which Express populates from the socket.
      const rawIp = req.headers['x-forwarded-for'];
      const clientIp = Array.isArray(rawIp) ? rawIp[0] : (rawIp || req.ip || '127.0.0.1');

      // User identity – only populated when `authenticate` middleware ran.
      // Public routes (login, webhooks, health) won't have these fields.
      // user_id is always the BarrierX UUID (never AgentX DB id).
      const identity = resolveAnalyticsIdentity((req as any).user);

      // Structured error from errorHandler (res.locals.analyticsError)
      const analyticsErr = (res.locals as any).analyticsError as
        | { name: string; message: string; statusCode: number }
        | undefined;

      trackEvent({
        type: 'api',
        request_path: pathname,
        http_method: req.method,
        client_ip: clientIp,
        status_code: statusCode,
        duration_ms: durationMs,
        timestamp: new Date().toISOString(),
        tenant_id: identity.tenantId,
        user_id: identity.userId,
        user_email: identity.userEmail,
        meta: { product: 'agentx' },
        ...(statusCode >= 400
          ? {
              message:
                analyticsErr?.message ||
                (statusCode >= 500 ? 'Internal server error' : `Client error ${statusCode}`),
              error: {
                name:
                  analyticsErr?.name ||
                  (statusCode >= 500 ? 'ServerError' : 'ClientError'),
              },
            }
          : {}),
      });
    } catch {
      // Never let analytics failure affect the request lifecycle.
    }
  });

  next();
}
