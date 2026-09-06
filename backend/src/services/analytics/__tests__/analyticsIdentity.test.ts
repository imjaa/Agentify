import { describe, it, expect } from 'vitest';
import {
  resolveAnalyticsIdentity,
  analyticsCtxFromUser,
} from '../analyticsIdentity';

describe('resolveAnalyticsIdentity', () => {
  it('uses BarrierX UUID and never AgentX DB id', () => {
    const identity = resolveAnalyticsIdentity({
      tenantSlug: 'acme',
      email: 'u@acme.com',
      barrierxUserId: 'bx-uuid',
    });

    expect(identity).toEqual({
      tenantId: 'acme',
      userId: 'bx-uuid',
      userEmail: 'u@acme.com',
    });
  });

  it('omits userId when barrierxUserId is missing', () => {
    const identity = resolveAnalyticsIdentity({
      tenantSlug: 'acme',
      email: 'u@acme.com',
    });

    expect(identity.userId).toBeUndefined();
    expect(identity.tenantId).toBe('acme');
  });

  it('builds LLM ctx from user with BarrierX id', () => {
    expect(
      analyticsCtxFromUser(
        { tenantSlug: 'acme', barrierxUserId: 'bx-1', email: 'a@b.com' },
        { taskName: 'intent_parsing' },
      ),
    ).toEqual({
      tenantId: 'acme',
      userId: 'bx-1',
      taskName: 'intent_parsing',
    });
  });
});
