/**
 * Ingest Controller
 *
 * Proxies frontend analytics events from the browser to BarrierX.
 * The real ingest secret never leaves the server — this endpoint:
 *
 *   1. Authenticates the session (JWT / httpOnly cookie)
 *   2. Overwrites client-supplied tenant_id / user_id with trusted JWT values
 *      (user_id = BarrierX UUID only — never AgentX DB id)
 *   3. Stamps properties.product = "agentx"
 *   4. Caps at 100 events / 512 KB per request
 *   5. Forwards to BarrierX /api/ingest (fire-and-forget)
 *   6. Returns 202 Accepted immediately
 */

import { Response } from 'express';
import axios from 'axios';
import { AuthRequest } from '../middlewares/auth';
import { config } from '../config/env';
import { resolveAnalyticsIdentity } from '../services/analytics/analyticsIdentity';
import {
  recordIngestFailure,
  recordIngestSuccess,
} from '../services/analytics/barrierxAnalyticsClient';

const MAX_EVENTS = 100;
const MAX_BODY_BYTES = 512 * 1024; // 512 KB
const FORWARD_TIMEOUT_MS = 2_000;

function estimateBodyBytes(events: Record<string, unknown>[]): number {
  return Buffer.byteLength(JSON.stringify({ events }), 'utf8');
}

/**
 * POST /api/ingest
 *
 * Body: { events: Array<Record<string, unknown>> }
 *
 * All identity fields (tenant_id, user_id, user_email) are overwritten
 * from the authenticated session — client-supplied values are ignored.
 */
export async function handleIngest(req: AuthRequest, res: Response): Promise<void> {
  // ── Guard: analytics disabled ──────────────────────────────
  if (!config.barrierxAnalytics.enabled || !config.barrierxAnalytics.url) {
    res.status(202).json({ ok: true, forwarded: 0 });
    return;
  }

  // ── Parse body ────────────────────────────────────────────
  const body = req.body;
  if (!body || !Array.isArray(body.events)) {
    res.status(400).json({ error: 'Body must contain an "events" array' });
    return;
  }

  // ── Cap at 100 events / 512 KB ────────────────────────────
  let events = body.events.slice(0, MAX_EVENTS);
  if (estimateBodyBytes(events) >= MAX_BODY_BYTES) {
    // Trim from the end until under the limit
    while (events.length > 1 && estimateBodyBytes(events) >= MAX_BODY_BYTES) {
      events.pop();
    }
  }

  if (events.length === 0) {
    res.status(202).json({ ok: true, forwarded: 0 });
    return;
  }

  // ── Trusted identity from JWT (BarrierX UUID only) ────────
  const identity = resolveAnalyticsIdentity(req.user);

  // ── Stamp each event ──────────────────────────────────────
  const stamped = events.map((event: Record<string, unknown>) => {
    const e = { ...event };

    // Overwrite identity — client values are ignored
    e.tenant_id = identity.tenantId;
    if (identity.userId) e.user_id = identity.userId;
    else delete e.user_id;
    if (identity.userEmail) e.user_email = identity.userEmail;

    // Ensure timestamp is ISO-8601 UTC
    if (!e.timestamp || typeof e.timestamp !== 'string') {
      e.timestamp = new Date().toISOString();
    }

    // Frontend events: stamp properties.product
    const type = e.type;
    if (type === 'frontend') {
      const props = { ...(e.properties as Record<string, unknown> || {}) };
      props.product = 'agentx';
      e.properties = props;
    }

    return e;
  });

  // ── Forward to BarrierX (fire-and-forget) ─────────────────
  const payload = JSON.stringify({ events: stamped });

  axios
    .post(`${config.barrierxAnalytics.url}/api/ingest`, payload, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.barrierxAnalytics.ingestSecret}`,
      },
      timeout: FORWARD_TIMEOUT_MS,
      maxRedirects: 0,
      transformRequest: [(data: string) => data],
    })
    .then(() => {
      recordIngestSuccess();
    })
    .catch((err) => {
      recordIngestFailure({
        eventCount: stamped.length,
        message: String(err?.message || err),
        source: 'proxy',
      });
    });

  // ── Respond immediately ───────────────────────────────────
  res.status(202).json({ ok: true, forwarded: stamped.length });
}
