/**
 * BarrierX Analytics — Smoke Test
 *
 * Sends one API event directly to the BarrierX ingest endpoint and
 * expects HTTP 202 Accepted. Verifies:
 *   1. BARRIERX_ANALYTICS_URL is set
 *   2. BARRIERX_ANALYTICS_INGEST_SECRET is set
 *   3. The endpoint accepts a valid event and returns 202
 *   4. The event includes meta.product = "agentx"
 *
 * Usage:
 *   npx ts-node src/scripts/smokeTestAnalytics.ts
 *
 * Exit codes:
 *   0  — all checks passed
 *   1  — one or more checks failed
 */

import axios from 'axios';
import { config } from '../config/env';

const ENDPOINT_TIMEOUT_MS = 5_000;

interface SmokeEvent {
  type: string;
  request_path: string;
  http_method: string;
  client_ip: string;
  status_code: number;
  duration_ms: number;
  timestamp: string;
  tenant_id: string;
  meta: { product: string };
}

function buildTestEvent(): SmokeEvent {
  return {
    type: 'api',
    request_path: '/api/smoke-test',
    http_method: 'GET',
    client_ip: '127.0.0.1',
    status_code: 200,
    duration_ms: 42,
    timestamp: new Date().toISOString(),
    tenant_id: 'agentx',
    meta: { product: 'agentx' },
  };
}

async function main(): Promise<void> {
  const errors: string[] = [];

  console.log('');
  console.log('='.repeat(60));
  console.log('  BarrierX Analytics — Smoke Test');
  console.log('='.repeat(60));

  // ── 1. Configuration checks ───────────────────────────────────

  const url = config.barrierxAnalytics.url;
  const secret = config.barrierxAnalytics.ingestSecret;
  const enabled = config.barrierxAnalytics.enabled;

  console.log('');
  console.log(`  Enabled:      ${enabled}`);
  console.log(`  URL:          ${url || '(not set)'}`);
  console.log(`  Secret:       ${secret ? '***' + secret.slice(-4) : '(not set)'}`);

  if (!enabled) {
    errors.push('BARRIERX_ANALYTICS_ENABLED is not true (or is "false")');
  }

  if (!url) {
    errors.push('BARRIERX_ANALYTICS_URL is not set');
  }

  if (!secret) {
    errors.push('BARRIERX_ANALYTICS_INGEST_SECRET is not set');
  }

  if (errors.length > 0) {
    console.log('');
    console.log('  ❌ Configuration errors:');
    for (const e of errors) {
      console.log(`     • ${e}`);
    }
    console.log('');
    console.log('  Set the required env vars and try again.');
    console.log('='.repeat(60));
    process.exit(1);
  }

  // ── 2. Send test event ────────────────────────────────────────

  const event = buildTestEvent();
  const body = JSON.stringify({ events: [event] });

  console.log('');
  console.log(`  Sending 1 event to ${url}/api/ingest ...`);

  const startTime = Date.now();

  try {
    const response = await axios.post(`${url}/api/ingest`, body, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
      },
      timeout: ENDPOINT_TIMEOUT_MS,
      maxRedirects: 0,
      // Prevent axios from parsing the body — we only need status
      validateStatus: () => true,
    });

    const durationMs = Date.now() - startTime;

    console.log('');
    console.log(`  Response status: ${response.status}`);
    console.log(`  Response time:   ${durationMs}ms`);

    // ── 3. Validate response ──────────────────────────────────

    if (response.status === 202) {
      console.log('');
      console.log('  ✅ 202 Accepted — event ingested successfully');
    } else {
      console.log('');
      console.log(`  ❌ Expected 202, got ${response.status}`);
      if (response.data) {
        console.log(`  Response body: ${JSON.stringify(response.data).substring(0, 200)}`);
      }
      errors.push(`Expected HTTP 202, got ${response.status}`);
    }
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    console.log('');
    console.log(`  ❌ Request failed after ${durationMs}ms`);
    console.log(`  Error: ${err?.message || err}`);
    errors.push(`Request failed: ${err?.message || err}`);
  }

  // ── 4. Summary ──────────────────────────────────────────────

  console.log('');
  console.log('-'.repeat(60));

  if (errors.length === 0) {
    console.log('  All checks passed ✅');
    console.log('='.repeat(60));
    process.exit(0);
  } else {
    console.log(`  ${errors.length} check(s) failed ❌`);
    for (const e of errors) {
      console.log(`     • ${e}`);
    }
    console.log('='.repeat(60));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Unexpected error:', err);
  process.exit(1);
});
