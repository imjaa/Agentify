import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockAnalyticsConfig } = vi.hoisted(() => ({
  mockAnalyticsConfig: {
    enabled: true,
    url: 'https://analytics.test',
    ingestSecret: 'server-secret',
  },
}));

vi.mock('../../config/env', () => ({
  config: {
    barrierxAnalytics: mockAnalyticsConfig,
  },
}));

vi.mock('axios', () => ({
  default: {
    post: vi.fn().mockResolvedValue({ status: 202, data: { accepted: 1 } }),
  },
}));

vi.mock('../../utils/jwt', () => ({
  verifyToken: vi.fn(),
}));

import axios from 'axios';
import { verifyToken } from '../../utils/jwt';
import { authenticate, AuthRequest } from '../../middlewares/auth';
import { handleIngest } from '../../controllers/ingestController';
import { Response } from 'express';

const mockedPost = vi.mocked(axios.post);
const mockedVerify = vi.mocked(verifyToken);

function mockRes() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
}

describe('ingest proxy auth rejection', () => {
  beforeEach(() => {
    mockedVerify.mockReset();
  });

  it('rejects requests with no token (401)', () => {
    const req = { cookies: {}, headers: {} } as AuthRequest;
    const res = mockRes();
    const next = vi.fn();

    authenticate(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'No token provided' });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects invalid tokens (401)', () => {
    mockedVerify.mockImplementation(() => {
      throw new Error('invalid');
    });

    const req = {
      cookies: {},
      headers: { authorization: 'Bearer bad-token' },
    } as AuthRequest;
    const res = mockRes();
    const next = vi.fn();

    authenticate(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('ingest proxy identity overwrite', () => {
  beforeEach(() => {
    mockedPost.mockClear();
    mockedPost.mockResolvedValue({ status: 202, data: { accepted: 1 } });
    mockAnalyticsConfig.enabled = true;
    mockAnalyticsConfig.url = 'https://analytics.test';
    mockAnalyticsConfig.ingestSecret = 'server-secret';
  });

  it('overwrites client tenant_id / user_id with BarrierX JWT identity', async () => {
    const req = {
      user: {
        userId: 'agentx-db-id',
        email: 'real@acme.com',
        role: 'USER',
        tenantSlug: 'acme',
        barrierxUserId: 'bx-user-uuid-1',
      },
      body: {
        events: [
          {
            type: 'frontend',
            event_type: 'page_view',
            page_url: 'https://app.example/dashboard',
            timestamp: '2026-08-29T10:00:00.000Z',
            session_id: 'sess-1',
            tenant_id: 'hacked-should-be-overwritten',
            user_id: 'fake-user',
            user_email: 'attacker@evil.com',
            properties: { product: 'spoofed' },
          },
        ],
      },
    } as AuthRequest;

    const res = mockRes();
    await handleIngest(req, res);

    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ ok: true, forwarded: 1 });
    expect(mockedPost).toHaveBeenCalledTimes(1);

    const payload = JSON.parse(mockedPost.mock.calls[0][1] as string);
    const event = payload.events[0];

    expect(event.tenant_id).toBe('acme');
    expect(event.user_id).toBe('bx-user-uuid-1');
    expect(event.user_id).not.toBe('agentx-db-id');
    expect(event.user_id).not.toBe('fake-user');
    expect(event.user_email).toBe('real@acme.com');
    expect(event.properties.product).toBe('agentx');

    expect(mockedPost.mock.calls[0][2]).toMatchObject({
      timeout: 2000,
      headers: {
        Authorization: 'Bearer server-secret',
      },
    });
  });

  it('omits user_id when JWT has no barrierxUserId (no AgentX id fallback)', async () => {
    const req = {
      user: {
        userId: 'agentx-db-id',
        email: 'user@acme.com',
        role: 'USER',
        tenantSlug: 'acme',
        barrierxUserId: '',
      },
      body: {
        events: [
          {
            type: 'frontend',
            event_type: 'click',
            page_url: 'https://app.example',
            timestamp: '2026-08-29T10:00:00.000Z',
            session_id: 'sess-2',
            user_id: 'client-spoof',
          },
        ],
      },
    } as AuthRequest;

    const res = mockRes();
    await handleIngest(req, res);

    const event = JSON.parse(mockedPost.mock.calls[0][1] as string).events[0];
    expect(event.tenant_id).toBe('acme');
    expect(event.user_id).toBeUndefined();
  });

  it('returns 400 when body.events is missing', async () => {
    const req = {
      user: {
        userId: 'u1',
        email: 'a@b.com',
        role: 'USER',
        tenantSlug: 'acme',
        barrierxUserId: 'bx-1',
      },
      body: {},
    } as AuthRequest;

    const res = mockRes();
    await handleIngest(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockedPost).not.toHaveBeenCalled();
  });
});
