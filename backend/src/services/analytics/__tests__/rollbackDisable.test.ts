/**
 * Phase 3.6 — Rollback verification
 *
 * Proves BARRIERX_ANALYTICS_ENABLED=false (config.barrierxAnalytics.enabled=false)
 * fully disables analytics emission across:
 *   1. Ingest client (trackEvent / flush)
 *   2. API middleware
 *   3. Frontend ingest proxy
 *   4. Downstream emitters that call trackEvent (LLM / cost helpers)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import type { Request, Response, NextFunction } from 'express';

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
    deepseek: { apiKey: 'test-key' },
  },
}));

vi.mock('axios', () => ({
  default: {
    post: vi.fn().mockResolvedValue({ status: 202, data: { accepted: 1 } }),
  },
}));

vi.mock('ai', () => ({
  generateText: vi.fn(),
  generateObject: vi.fn(),
}));

vi.mock('@ai-sdk/deepseek', () => ({
  createDeepSeek: () => () => 'deepseek-chat',
}));

import axios from 'axios';
import { generateText } from 'ai';
import {
  trackEvent,
  flushNow,
  resetAnalyticsClientForTests,
} from '../barrierxAnalyticsClient';
import { barrierxAnalyticsMiddleware } from '../../../middlewares/analyticsMiddleware';
import { handleIngest } from '../../../controllers/ingestController';
import { AuthRequest } from '../../../middlewares/auth';
import { generateCompletion } from '../../llm/deepseekService';
import {
  trackElevenLabsCost,
  trackTwilioSmsCost,
} from '../costTrackingService';

const mockedPost = vi.mocked(axios.post);
const mockedGenerateText = vi.mocked(generateText);

describe('Phase 3.6 rollback — BARRIERX_ANALYTICS_ENABLED=false', () => {
  beforeEach(() => {
    resetAnalyticsClientForTests();
    mockedPost.mockClear();
    mockedPost.mockResolvedValue({ status: 202, data: { accepted: 1 } });
    mockedGenerateText.mockReset();
    // Simulate env BARRIERX_ANALYTICS_ENABLED=false
    mockAnalyticsConfig.enabled = false;
    mockAnalyticsConfig.url = 'https://analytics.test';
    mockAnalyticsConfig.ingestSecret = 'test-ingest-secret';
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    resetAnalyticsClientForTests();
    mockAnalyticsConfig.enabled = true;
  });

  it('ingest client does not POST when disabled', async () => {
    trackEvent({ type: 'api', request_path: '/v1/agents/run' });
    trackEvent({
      type: 'llm',
      integration_name: 'deepseek',
      success: true,
    });
    await flushNow();

    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('API middleware skips tracking but still calls next()', () => {
    const next = vi.fn();
    const resEmitter = new EventEmitter();
    const res = Object.assign(resEmitter, {
      statusCode: 200,
      locals: {},
    }) as unknown as Response & EventEmitter;

    const req = {
      method: 'GET',
      path: '/api/workflows',
      baseUrl: '',
      route: { path: '/api/workflows' },
      ip: '127.0.0.1',
      headers: {},
      user: {
        tenantSlug: 'acme',
        barrierxUserId: 'bx-1',
        email: 'a@b.com',
      },
    } as unknown as Request;

    barrierxAnalyticsMiddleware(req, res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    // finish must not emit analytics even if it fires
    resEmitter.emit('finish');
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('ingest proxy returns 202 forwarded:0 and does not forward', async () => {
    const req = {
      user: {
        userId: 'agentx-db',
        email: 'rep@acme.com',
        role: 'USER',
        tenantSlug: 'acme',
        barrierxUserId: 'bx-user-1',
      },
      body: {
        events: [
          {
            type: 'frontend',
            event_type: 'page_view',
            page_url: 'https://agentx.example/app',
            timestamp: '2026-08-29T10:00:00.000Z',
            session_id: 'sess-1',
          },
        ],
      },
    } as AuthRequest;

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };

    await handleIngest(req, res as any);

    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ ok: true, forwarded: 0 });
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('DeepSeek success path does not ingest when disabled', async () => {
    mockedGenerateText.mockResolvedValue({
      text: 'ok',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    } as any);

    await generateCompletion({
      prompt: 'hi',
      ctx: { tenantId: 'acme', userId: 'bx-1', taskName: 'intent_parsing' },
    });
    await flushNow();

    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('ElevenLabs + Twilio cost helpers do not ingest when disabled', async () => {
    trackElevenLabsCost({
      durationSeconds: 60,
      success: true,
      ctx: { tenantId: 'acme', userId: 'bx-1' },
    });
    trackTwilioSmsCost({
      success: true,
      ctx: { tenantId: 'acme', userId: 'bx-1' },
    });
    await flushNow();

    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('re-enabling analytics restores ingest', async () => {
    mockAnalyticsConfig.enabled = true;

    trackEvent({ type: 'api', request_path: '/health-sample' });
    await flushNow();

    expect(mockedPost).toHaveBeenCalledTimes(1);
  });

  it('env contract: only the exact string "false" disables (matches env.ts)', () => {
    // Mirrors: enabled: process.env.BARRIERX_ANALYTICS_ENABLED !== 'false'
    const parseEnabled = (value: string | undefined) => value !== 'false';
    expect(parseEnabled(undefined)).toBe(true);
    expect(parseEnabled('true')).toBe(true);
    expect(parseEnabled('')).toBe(true);
    expect(parseEnabled('false')).toBe(false);
  });
});
