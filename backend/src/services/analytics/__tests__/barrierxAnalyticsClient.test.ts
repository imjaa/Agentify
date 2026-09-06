import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockAnalyticsConfig } = vi.hoisted(() => ({
  mockAnalyticsConfig: {
    enabled: true,
    url: 'https://analytics.test',
    ingestSecret: 'test-ingest-secret',
  },
}));

vi.mock('../../../config/env', () => ({
  config: {
    barrierxAnalytics: mockAnalyticsConfig,
  },
}));

vi.mock('axios', () => ({
  default: {
    post: vi.fn().mockResolvedValue({ status: 202, data: { accepted: 1 } }),
  },
}));

import axios from 'axios';
import {
  trackEvent,
  flushNow,
  resetAnalyticsClientForTests,
  splitIntoChunks,
  ANALYTICS_CLIENT_LIMITS,
} from '../barrierxAnalyticsClient';

const mockedPost = vi.mocked(axios.post);

function parsePostedEvents(callIndex = 0): Record<string, unknown>[] {
  const body = mockedPost.mock.calls[callIndex]?.[1] as string;
  return JSON.parse(body).events;
}

describe('barrierxAnalyticsClient', () => {
  beforeEach(() => {
    resetAnalyticsClientForTests();
    mockedPost.mockClear();
    mockedPost.mockResolvedValue({ status: 202, data: { accepted: 1 } });
    mockAnalyticsConfig.enabled = true;
    mockAnalyticsConfig.url = 'https://analytics.test';
    mockAnalyticsConfig.ingestSecret = 'test-ingest-secret';
  });

  afterEach(() => {
    resetAnalyticsClientForTests();
  });

  it('no-ops when analytics is disabled or unconfigured', async () => {
    mockAnalyticsConfig.enabled = false;
    trackEvent({ type: 'api', request_path: '/x' });
    await flushNow();
    expect(mockedPost).not.toHaveBeenCalled();

    mockAnalyticsConfig.enabled = true;
    mockAnalyticsConfig.url = '';
    trackEvent({ type: 'api', request_path: '/x' });
    await flushNow();
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('batches events and flushes with Bearer auth + 2s timeout', async () => {
    trackEvent({ type: 'api', n: 1 });
    trackEvent({ type: 'api', n: 2 });
    await flushNow();

    expect(mockedPost).toHaveBeenCalledTimes(1);
    expect(mockedPost.mock.calls[0][0]).toBe('https://analytics.test/api/ingest');
    expect(mockedPost.mock.calls[0][2]).toMatchObject({
      timeout: ANALYTICS_CLIENT_LIMITS.REQUEST_TIMEOUT_MS,
      headers: {
        Authorization: 'Bearer test-ingest-secret',
        'Content-Type': 'application/json',
      },
    });
    expect(parsePostedEvents()).toHaveLength(2);
  });

  it('chunks by count (max 100) and sends every chunk', async () => {
    for (let i = 0; i < 250; i++) {
      trackEvent({ type: 'api', i });
    }
    // First 100 / 200 may have auto-flushed; wait for in-flight then drain rest
    await flushNow();

    expect(mockedPost.mock.calls.length).toBeGreaterThanOrEqual(3);

    const totalSent = mockedPost.mock.calls.reduce((sum, call) => {
      const events = JSON.parse(call[1] as string).events as unknown[];
      expect(events.length).toBeLessThanOrEqual(
        ANALYTICS_CLIENT_LIMITS.MAX_EVENTS_PER_REQUEST,
      );
      return sum + events.length;
    }, 0);

    expect(totalSent).toBe(250);
  });

  it('splitIntoChunks splits oversized batches under 512KB', () => {
    const big = 'x'.repeat(200_000);
    const events = [
      { type: 'api', payload: big },
      { type: 'api', payload: big },
      { type: 'api', payload: big },
    ];

    const chunks = splitIntoChunks(events);
    expect(chunks.length).toBeGreaterThan(1);

    for (const chunk of chunks) {
      const bytes = Buffer.byteLength(JSON.stringify({ events: chunk }), 'utf8');
      // Multi-event chunks must stay within the limit; lone oversized is allowed alone
      if (chunk.length > 1) {
        expect(bytes).toBeLessThanOrEqual(ANALYTICS_CLIENT_LIMITS.MAX_BODY_BYTES);
      }
    }

    expect(chunks.flat()).toHaveLength(3);
  });

  it('redacts sensitive fields before send', async () => {
    trackEvent({
      type: 'api',
      request_path: '/login',
      token: 'super-secret',
      detail: {
        authorization: 'Bearer abc',
        password: 'hunter2',
        safe: 'ok',
      },
    });
    await flushNow();

    const [event] = parsePostedEvents();
    expect(event.token).toBe('[REDACTED]');
    expect((event.detail as Record<string, unknown>).authorization).toBe('[REDACTED]');
    expect((event.detail as Record<string, unknown>).password).toBe('[REDACTED]');
    expect((event.detail as Record<string, unknown>).safe).toBe('ok');
  });

  it('logs and does not throw when ingest times out', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockedPost.mockRejectedValueOnce(new Error('timeout of 2000ms exceeded'));

    trackEvent({ type: 'api', request_path: '/slow' });
    await expect(flushNow()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0]?.[0])).toContain('ingest failed');
    warn.mockRestore();
  });
});
