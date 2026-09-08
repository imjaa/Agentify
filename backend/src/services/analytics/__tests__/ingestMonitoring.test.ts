import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockAnalyticsConfig } = vi.hoisted(() => ({
  mockAnalyticsConfig: {
    enabled: true,
    url: 'https://analytics.test',
    ingestSecret: 'test-ingest-secret',
    failureAlertThreshold: 3,
  },
}));

vi.mock('../../../config/env', () => ({
  config: {
    barrierxAnalytics: mockAnalyticsConfig,
  },
}));

vi.mock('axios', () => ({
  default: {
    post: vi.fn(),
  },
}));

import axios from 'axios';
import {
  trackEvent,
  flushNow,
  resetAnalyticsClientForTests,
  getAnalyticsIngestStats,
  recordIngestFailure,
  recordIngestSuccess,
} from '../barrierxAnalyticsClient';

const mockedPost = vi.mocked(axios.post);

describe('Phase 3.4 monitoring — failed ingest counter + alert', () => {
  beforeEach(() => {
    resetAnalyticsClientForTests();
    mockedPost.mockReset();
    mockAnalyticsConfig.enabled = true;
    mockAnalyticsConfig.url = 'https://analytics.test';
    mockAnalyticsConfig.ingestSecret = 'test-ingest-secret';
    mockAnalyticsConfig.failureAlertThreshold = 3;
  });

  afterEach(() => {
    resetAnalyticsClientForTests();
  });

  it('increments failure counters and logs warn on ingest error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedPost.mockRejectedValue(new Error('timeout of 2000ms exceeded'));

    trackEvent({ type: 'api', n: 1 });
    await flushNow();

    expect(getAnalyticsIngestStats()).toMatchObject({
      totalFailures: 1,
      consecutiveFailures: 1,
      totalSuccesses: 0,
      failureAlertThreshold: 3,
    });
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0]?.[0])).toContain('ingest failed');
    expect(error).not.toHaveBeenCalled();

    warn.mockRestore();
    error.mockRestore();
  });

  it('emits ALERT on console.error when consecutive failures hit threshold', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedPost.mockRejectedValue(new Error('ECONNREFUSED'));

    for (let i = 0; i < 3; i++) {
      trackEvent({ type: 'api', i });
      await flushNow();
    }

    expect(getAnalyticsIngestStats().consecutiveFailures).toBe(3);
    expect(getAnalyticsIngestStats().totalFailures).toBe(3);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain('ALERT');
    expect(String(error.mock.calls[0]?.[0])).toContain('3 consecutive');

    warn.mockRestore();
    error.mockRestore();
  });

  it('re-alerts on every multiple of the threshold (3, 6, …)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    for (let i = 0; i < 6; i++) {
      recordIngestFailure({
        eventCount: 1,
        message: `fail-${i}`,
        source: 'client',
      });
    }

    expect(getAnalyticsIngestStats().consecutiveFailures).toBe(6);
    expect(error).toHaveBeenCalledTimes(2); // at 3 and 6
    expect(String(error.mock.calls[1]?.[0])).toContain('6 consecutive');

    warn.mockRestore();
    error.mockRestore();
  });

  it('resets consecutiveFailures after a success', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    mockedPost.mockRejectedValueOnce(new Error('fail-1'));
    trackEvent({ type: 'api', n: 1 });
    await flushNow();

    mockedPost.mockRejectedValueOnce(new Error('fail-2'));
    trackEvent({ type: 'api', n: 2 });
    await flushNow();

    expect(getAnalyticsIngestStats().consecutiveFailures).toBe(2);

    mockedPost.mockResolvedValueOnce({ status: 202, data: { accepted: 1 } });
    trackEvent({ type: 'api', n: 3 });
    await flushNow();

    expect(getAnalyticsIngestStats()).toMatchObject({
      consecutiveFailures: 0,
      totalSuccesses: 1,
      totalFailures: 2,
    });
    expect(error).not.toHaveBeenCalled(); // never hit threshold of 3

    warn.mockRestore();
    error.mockRestore();
  });

  it('proxy-source failures share the same counter/alert path', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    recordIngestFailure({
      eventCount: 2,
      message: 'proxy timeout',
      source: 'proxy',
    });
    recordIngestFailure({
      eventCount: 2,
      message: 'proxy timeout',
      source: 'proxy',
    });
    recordIngestFailure({
      eventCount: 2,
      message: 'proxy timeout',
      source: 'proxy',
    });

    expect(getAnalyticsIngestStats().totalFailures).toBe(3);
    expect(String(warn.mock.calls[0]?.[0])).toContain('source=proxy');
    expect(String(error.mock.calls[0]?.[0])).toContain('ALERT');
    expect(String(error.mock.calls[0]?.[0])).toContain('source=proxy');

    recordIngestSuccess();
    expect(getAnalyticsIngestStats().consecutiveFailures).toBe(0);

    warn.mockRestore();
    error.mockRestore();
  });
});
