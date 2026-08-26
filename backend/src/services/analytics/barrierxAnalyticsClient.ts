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

export interface AnalyticsEvent {
  type: 'api' | 'frontend' | 'llm';
  timestamp: string;
  [key: string]: unknown;
}

let buffer: AnalyticsEvent[] = [];
let flushTimer: ReturnType<typeof setInterval> | null = null;
let isFlushing = false;

function isConfigured(): boolean {
  return (
    config.barrierxAnalytics.enabled &&
    !!config.barrierxAnalytics.url &&
    !!config.barrierxAnalytics.ingestSecret
  );
}

function estimateBodyBytes(events: AnalyticsEvent[]): number {
  return Buffer.byteLength(JSON.stringify({ events }), 'utf8');
}

async function sendBatch(events: AnalyticsEvent[]): Promise<void> {
  if (events.length === 0) return;
  if (!isConfigured()) return;
  if (isFlushing) return; // avoid concurrent flushes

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

  const chunks: AnalyticsEvent[][] = [];
  let current: AnalyticsEvent[] = [];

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

export function trackEvent(event: AnalyticsEvent): void {
  if (!isConfigured()) return;

  buffer.push(event);

  if (buffer.length >= MAX_EVENTS_PER_REQUEST) {
    flush();
  }

  startTimer();
}

export function trackEvents(events: AnalyticsEvent[]): void {
  for (const event of events) {
    trackEvent(event);
  }
}

export async function flushNow(): Promise<void> {
  flush();
  await new Promise((r) => setTimeout(r, 50));
}

export function shutdownAnalytics(): void {
  stopTimer();
  flush();
}

process.on('SIGTERM', shutdownAnalytics);
process.on('SIGINT', shutdownAnalytics);
