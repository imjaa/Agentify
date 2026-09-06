/**
 * BarrierX Analytics Ingest Client
 *
 * Fire-and-forget event sender. Batches events and flushes:
 *   1. Every 2 seconds (tick)
 *   2. When the buffer reaches 100 events (request limit)
 *   3. On process exit (flush remaining)
 *
 * Never blocks or throws into the caller.
 */

import axios from 'axios';
import { config } from '../../config/env';
import { redactSensitiveFields } from './redactSensitiveFields';

const FLUSH_INTERVAL_MS = 2_000;
const MAX_EVENTS_PER_REQUEST = 100;
const MAX_BODY_BYTES = 512 * 1024; // 512 KB
const REQUEST_TIMEOUT_MS = 2_000;

let buffer: Record<string, unknown>[] = [];
let flushTimer: ReturnType<typeof setInterval> | null = null;
/** In-flight drain promise — concurrent flush/flushNow await this instead of dropping. */
let activeFlush: Promise<void> | null = null;

function isConfigured(): boolean {
  return (
    config.barrierxAnalytics.enabled &&
    !!config.barrierxAnalytics.url &&
    !!config.barrierxAnalytics.ingestSecret
  );
}

function estimateBodyBytes(events: Record<string, unknown>[]): number {
  return Buffer.byteLength(JSON.stringify({ events }), 'utf8');
}

/**
 * Split events into ingest-safe chunks (≤100 events and ≤512 KB each).
 * A single oversized event is sent alone (best-effort; ingest may still reject).
 */
export function splitIntoChunks(
  events: Record<string, unknown>[],
): Record<string, unknown>[][] {
  const chunks: Record<string, unknown>[][] = [];
  let current: Record<string, unknown>[] = [];

  for (const event of events) {
    const wouldExceedCount = current.length >= MAX_EVENTS_PER_REQUEST;
    const wouldExceedSize =
      current.length > 0 &&
      estimateBodyBytes(current.concat(event)) > MAX_BODY_BYTES;

    if (wouldExceedCount || wouldExceedSize) {
      chunks.push(current);
      current = [];
    }

    current.push(event);

    // Lone event already over the size cap — cannot split further.
    if (current.length === 1 && estimateBodyBytes(current) > MAX_BODY_BYTES) {
      chunks.push(current);
      current = [];
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

async function sendBatch(events: Record<string, unknown>[]): Promise<void> {
  if (events.length === 0) return;
  if (!isConfigured()) return;

  try {
    const body = JSON.stringify({ events });

    await axios.post(`${config.barrierxAnalytics.url}/api/ingest`, body, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.barrierxAnalytics.ingestSecret}`,
      },
      timeout: REQUEST_TIMEOUT_MS,
      maxRedirects: 0,
      transformRequest: [(data: string) => data],
    });
  } catch (error: any) {
    console.warn(
      `[barrierx-analytics] ingest failed (${events.length} events):`,
      error?.message || error,
    );
  }
}

/**
 * Drain the buffer, sending every chunk sequentially.
 * Concurrent callers await the same in-flight drain, then re-check the buffer
 * so events enqueued during a send are never dropped.
 */
async function flushAsync(): Promise<void> {
  if (activeFlush) {
    await activeFlush;
    if (buffer.length > 0) {
      await flushAsync();
    }
    return;
  }

  activeFlush = (async () => {
    while (buffer.length > 0) {
      if (!isConfigured()) {
        buffer = [];
        return;
      }

      const toSend = buffer;
      buffer = [];

      for (const chunk of splitIntoChunks(toSend)) {
        await sendBatch(chunk);
      }
    }
  })().finally(() => {
    activeFlush = null;
  });

  await activeFlush;
}

function flush(): void {
  void flushAsync();
}

function startTimer(): void {
  if (flushTimer !== null) return;
  flushTimer = setInterval(flush, FLUSH_INTERVAL_MS);
  if (flushTimer.unref) flushTimer.unref();
}

function stopTimer(): void {
  if (flushTimer !== null) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Enqueue a single event for analytics ingest.
 * Sensitive field names are redacted before buffering.
 */
export function trackEvent(event: Record<string, unknown>): void {
  if (!isConfigured()) return;

  buffer.push(redactSensitiveFields(event) as Record<string, unknown>);

  if (buffer.length >= MAX_EVENTS_PER_REQUEST) {
    flush();
  }

  startTimer();
}

/**
 * Enqueue multiple events at once (e.g., from a batch endpoint).
 */
export function trackEvents(events: Record<string, unknown>[]): void {
  for (const event of events) {
    trackEvent(event);
  }
}

/**
 * Immediately flush all buffered events. Useful in tests or graceful shutdown.
 */
export async function flushNow(): Promise<void> {
  await flushAsync();
}

/**
 * Graceful shutdown hook — call from process.on('SIGTERM') / ('SIGINT').
 */
export function shutdownAnalytics(): void {
  stopTimer();
  flush();
}

/** Test-only: clear buffer / timer / flush lock between cases. */
export function resetAnalyticsClientForTests(): void {
  stopTimer();
  buffer = [];
  activeFlush = null;
}

export const ANALYTICS_CLIENT_LIMITS = {
  MAX_EVENTS_PER_REQUEST,
  MAX_BODY_BYTES,
  REQUEST_TIMEOUT_MS,
  FLUSH_INTERVAL_MS,
} as const;

if (process.env.NODE_ENV !== 'test') {
  process.on('SIGTERM', shutdownAnalytics);
  process.on('SIGINT', shutdownAnalytics);
}
