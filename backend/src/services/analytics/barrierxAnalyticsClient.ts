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

const FLUSH_INTERVAL_MS = 2_000;
const MAX_EVENTS_PER_REQUEST = 100;
const MAX_BODY_BYTES = 512 * 1024; // 512 KB
const REQUEST_TIMEOUT_MS = 2_000;

let buffer: Record<string, unknown>[] = [];
let flushTimer: ReturnType<typeof setInterval> | null = null;
let isFlushing = false;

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

async function sendBatch(events: Record<string, unknown>[]): Promise<void> {
  if (events.length === 0) return;
  if (!isConfigured()) return;
  if (isFlushing) return;

  isFlushing = true;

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
  } finally {
    isFlushing = false;
  }
}

function flush(): void {
  if (buffer.length === 0) return;

  const chunks: Record<string, unknown>[][] = [];
  let current: Record<string, unknown>[] = [];

  for (const event of buffer) {
    current.push(event);

    const atLimit = current.length >= MAX_EVENTS_PER_REQUEST;
    const overSize = estimateBodyBytes(current) >= MAX_BODY_BYTES;

    if (atLimit || overSize) {
      chunks.push(current);
      current = [];
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  buffer = [];

  for (const chunk of chunks) {
    void sendBatch(chunk);
  }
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
 */
export function trackEvent(event: Record<string, unknown>): void {
  if (!isConfigured()) return;

  buffer.push(event);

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
  flush();
  await new Promise((r) => setTimeout(r, 50));
}

/**
 * Graceful shutdown hook — call from process.on('SIGTERM') / ('SIGINT').
 */
export function shutdownAnalytics(): void {
  stopTimer();
  flush();
}

process.on('SIGTERM', shutdownAnalytics);
process.on('SIGINT', shutdownAnalytics);
