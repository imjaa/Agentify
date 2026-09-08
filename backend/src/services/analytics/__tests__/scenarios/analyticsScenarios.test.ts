/**
 * Phase 3.2 — Analytics scenario tests
 *
 * Covers end-to-end event shapes for:
 *   - success / fail API requests (middleware)
 *   - success / fail DeepSeek calls
 *   - browser frontend event through ingest proxy
 *   - ElevenLabs cost events
 *   - Twilio SMS cost events
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import type { Request, Response, NextFunction } from 'express';

const { mockAnalyticsConfig, trackEventMock } = vi.hoisted(() => ({
  mockAnalyticsConfig: {
    enabled: true,
    url: 'https://analytics.test',
    ingestSecret: 'server-secret',
  },
  trackEventMock: vi.fn(),
}));

vi.mock('../../../../config/env', () => ({
  config: {
    barrierxAnalytics: mockAnalyticsConfig,
    deepseek: { apiKey: 'test-deepseek-key' },
  },
}));

vi.mock('../../barrierxAnalyticsClient', () => ({
  trackEvent: trackEventMock,
  recordIngestSuccess: vi.fn(),
  recordIngestFailure: vi.fn(),
  getAnalyticsIngestStats: vi.fn(() => ({
    totalFailures: 0,
    totalSuccesses: 0,
    consecutiveFailures: 0,
    failureAlertThreshold: 5,
  })),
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
import { barrierxAnalyticsMiddleware } from '../../../../middlewares/analyticsMiddleware';
import { handleIngest } from '../../../../controllers/ingestController';
import { AuthRequest } from '../../../../middlewares/auth';
import { generateCompletion } from '../../../../services/llm/deepseekService';
import {
  trackElevenLabsCost,
  trackTwilioSmsCost,
} from '../../costTrackingService';
import {
  ELEVENLABS_PRICE_PER_MINUTE,
  TWILIO_PRICE_PER_SMS,
} from '../../../../config/pricing';

const mockedPost = vi.mocked(axios.post);
const mockedGenerateText = vi.mocked(generateText);

function createApiHarness(opts?: {
  statusCode?: number;
  user?: Record<string, unknown>;
  analyticsError?: { name: string; message: string; statusCode: number };
  path?: string;
  method?: string;
}) {
  const statusCode = opts?.statusCode ?? 200;
  const resEmitter = new EventEmitter() as EventEmitter & Response;
  const res = Object.assign(resEmitter, {
    statusCode,
    locals: opts?.analyticsError
      ? { analyticsError: opts.analyticsError }
      : {},
  }) as unknown as Response & EventEmitter;

  const req = {
    method: opts?.method ?? 'GET',
    path: opts?.path ?? '/api/workflows',
    baseUrl: '',
    route: { path: opts?.path ?? '/api/workflows' },
    ip: '203.0.113.10',
    headers: { 'x-forwarded-for': '198.51.100.7' },
    user: opts?.user,
  } as unknown as Request;

  return { req, res };
}

describe('Phase 3.2 scenarios', () => {
  beforeEach(() => {
    trackEventMock.mockClear();
    mockedPost.mockClear();
    mockedPost.mockResolvedValue({ status: 202, data: { accepted: 1 } });
    mockedGenerateText.mockReset();
    mockAnalyticsConfig.enabled = true;
    mockAnalyticsConfig.url = 'https://analytics.test';
    mockAnalyticsConfig.ingestSecret = 'server-secret';
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  // ── API request ────────────────────────────────────────────────────

  describe('API request', () => {
    it('emits success api event with agentx product + BarrierX user id', () => {
      const { req, res } = createApiHarness({
        statusCode: 200,
        user: {
          userId: 'agentx-db-id',
          email: 'rep@acme.com',
          tenantSlug: 'acme',
          barrierxUserId: 'bx-user-1',
        },
      });

      barrierxAnalyticsMiddleware(req, res, vi.fn() as NextFunction);
      res.emit('finish');

      expect(trackEventMock).toHaveBeenCalledTimes(1);
      const event = trackEventMock.mock.calls[0][0];
      expect(event).toMatchObject({
        type: 'api',
        http_method: 'GET',
        status_code: 200,
        client_ip: '198.51.100.7',
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        user_email: 'rep@acme.com',
        meta: { product: 'agentx' },
      });
      expect(event.message).toBeUndefined();
      expect(event.error).toBeUndefined();
      expect(typeof event.duration_ms).toBe('number');
    });

    it('emits fail api event with message + error from errorHandler', () => {
      const { req, res } = createApiHarness({
        statusCode: 500,
        user: {
          tenantSlug: 'acme',
          barrierxUserId: 'bx-user-1',
          email: 'rep@acme.com',
        },
        analyticsError: {
          name: 'TimeoutError',
          message: 'Upstream timed out',
          statusCode: 500,
        },
      });

      barrierxAnalyticsMiddleware(req, res, vi.fn() as NextFunction);
      res.emit('finish');

      const event = trackEventMock.mock.calls[0][0];
      expect(event).toMatchObject({
        type: 'api',
        status_code: 500,
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        meta: { product: 'agentx' },
        message: 'Upstream timed out',
        error: { name: 'TimeoutError' },
      });
    });
  });

  // ── DeepSeek ───────────────────────────────────────────────────────

  describe('DeepSeek call', () => {
    it('emits success llm event with tokens, cost_usd, source/runtime agentx', async () => {
      mockedGenerateText.mockResolvedValue({
        text: 'hello',
        usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      } as any);

      const text = await generateCompletion({
        prompt: 'say hi',
        ctx: {
          tenantId: 'acme',
          userId: 'bx-user-1',
          taskName: 'intent_parsing',
        },
      });

      expect(text).toBe('hello');
      expect(trackEventMock).toHaveBeenCalledTimes(1);
      const event = trackEventMock.mock.calls[0][0];
      expect(event).toMatchObject({
        type: 'llm',
        integration_name: 'deepseek',
        model: 'deepseek-chat',
        prompt_tokens: 100,
        completion_tokens: 50,
        total_tokens: 150,
        success: true,
        source: 'agentx',
        runtime: 'agentx',
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        task_name: 'intent_parsing',
      });
      expect(typeof event.cost_usd).toBe('number');
      expect(event.cost_usd).toBeGreaterThan(0);
      expect(event.error).toBeUndefined();
    });

    it('emits fail llm event with success:false and error object', async () => {
      mockedGenerateText.mockRejectedValue(new Error('rate limited'));

      await expect(
        generateCompletion({
          prompt: 'say hi',
          ctx: {
            tenantId: 'acme',
            userId: 'bx-user-1',
            taskName: 'intent_parsing',
          },
        }),
      ).rejects.toThrow(/DeepSeek completion failed/);

      expect(trackEventMock).toHaveBeenCalledTimes(1);
      const event = trackEventMock.mock.calls[0][0];
      expect(event).toMatchObject({
        type: 'llm',
        integration_name: 'deepseek',
        success: false,
        source: 'agentx',
        runtime: 'agentx',
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        error: {
          name: 'DeepSeekCompletionError',
          message: 'rate limited',
        },
      });
    });
  });

  // ── Browser event through proxy ─────────────────────────────────────

  describe('browser event through proxy', () => {
    it('forwards stamped frontend event to BarrierX ingest', async () => {
      // Proxy uses axios directly (not trackEvent) — assert forwarded body
      const req = {
        user: {
          userId: 'agentx-db-id',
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
              page_url: 'https://agentx.example/app/v2',
              timestamp: '2026-08-29T10:00:00.000Z',
              session_id: 'sess-browser-1',
              tenant_id: 'spoofed-tenant',
              user_id: 'spoofed-user',
              properties: { path: '/app/v2' },
            },
          ],
        },
      } as AuthRequest;

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      } as any;

      await handleIngest(req, res);

      expect(res.status).toHaveBeenCalledWith(202);
      expect(mockedPost).toHaveBeenCalledTimes(1);
      expect(mockedPost.mock.calls[0][0]).toBe(
        'https://analytics.test/api/ingest',
      );

      const payload = JSON.parse(mockedPost.mock.calls[0][1] as string);
      expect(payload.events).toHaveLength(1);
      expect(payload.events[0]).toMatchObject({
        type: 'frontend',
        event_type: 'page_view',
        session_id: 'sess-browser-1',
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        user_email: 'rep@acme.com',
        properties: { path: '/app/v2', product: 'agentx' },
      });
    });
  });

  // ── ElevenLabs ─────────────────────────────────────────────────────

  describe('ElevenLabs event', () => {
    it('emits success llm cost event with duration-based cost_usd', () => {
      trackElevenLabsCost({
        durationSeconds: 120,
        success: true,
        conversationId: 'conv-1',
        callType: 'pre_call',
        ctx: {
          tenantId: 'acme',
          userId: 'bx-user-1',
          taskName: 'pre_call',
        },
      });

      const event = trackEventMock.mock.calls[0][0];
      const expectedCost =
        Math.round(((120 / 60) * ELEVENLABS_PRICE_PER_MINUTE) * 1_000_000) /
        1_000_000;

      expect(event).toMatchObject({
        type: 'llm',
        integration_name: 'elevenlabs',
        model: 'elevenlabs-convai',
        success: true,
        source: 'agentx',
        runtime: 'agentx',
        cost_usd: expectedCost,
        duration_ms: 120_000,
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        task_name: 'pre_call',
        run_id: 'conv-1',
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
      });
    });

    it('emits fail llm cost event with error object', () => {
      trackElevenLabsCost({
        durationSeconds: 0,
        success: false,
        conversationId: 'conv-fail',
        ctx: { tenantId: 'acme', userId: 'bx-user-1' },
        error: { name: 'CallInitError', message: 'number busy' },
      });

      const event = trackEventMock.mock.calls[0][0];
      expect(event).toMatchObject({
        type: 'llm',
        integration_name: 'elevenlabs',
        success: false,
        source: 'agentx',
        runtime: 'agentx',
        cost_usd: 0,
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        error: { name: 'CallInitError', message: 'number busy' },
      });
    });
  });

  // ── Twilio ─────────────────────────────────────────────────────────

  describe('Twilio event', () => {
    it('emits success sms cost at TWILIO_PRICE_PER_SMS', () => {
      trackTwilioSmsCost({
        success: true,
        ctx: {
          tenantId: 'acme',
          userId: 'bx-user-1',
          taskName: 'sms_notification',
        },
      });

      expect(trackEventMock.mock.calls[0][0]).toMatchObject({
        type: 'llm',
        integration_name: 'twilio',
        model: 'twilio-sms',
        success: true,
        source: 'agentx',
        runtime: 'agentx',
        cost_usd: TWILIO_PRICE_PER_SMS,
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        task_name: 'sms_notification',
      });
    });

    it('emits fail sms event with cost_usd: 0 and error', () => {
      trackTwilioSmsCost({
        success: false,
        ctx: {
          tenantId: 'acme',
          userId: 'bx-user-1',
          taskName: 'sms_notification',
        },
        error: { name: 'TwilioSmsError', message: 'invalid number' },
      });

      expect(trackEventMock.mock.calls[0][0]).toMatchObject({
        type: 'llm',
        integration_name: 'twilio',
        success: false,
        source: 'agentx',
        runtime: 'agentx',
        cost_usd: 0,
        tenant_id: 'acme',
        user_id: 'bx-user-1',
        error: { name: 'TwilioSmsError', message: 'invalid number' },
      });
    });
  });
});
