import { Response } from 'express';
import { ServiceAuthRequest } from '../middlewares/serviceAuth';
import { triggerRexCall, RexCallPayload } from '../services/rexCallService';
import * as loggingService from '../services/loggingService';
import prisma from '../config/database';
import { getRedisClient } from '../config/redis';

const REX_CONCURRENCY_KEY = (tenantId: string) => `rex:concurrency:${tenantId}`;
const REX_COOLDOWN_KEY = (phoneNumber: string) => `rex:cooldown:${phoneNumber}`;
const REX_MAX_CONCURRENT_CALLS = 5;
const REX_CONCURRENCY_TTL = 600; // 10 min safety TTL to prevent stuck counters
const REX_COOLDOWN_TTL = 86400; // 24 hours in seconds

export const triggerCall = async (req: ServiceAuthRequest, res: Response): Promise<void> => {
  try {
    const {
      phoneNumber,
      callerName,
      context,
      tenantId,
      timezone,
      utcOffset,
      barrierxUserId,
      dealId,
      callPurpose,
      gatheringGoals,
      escalationId,
      callbackUrl,
      maxDurationSeconds
    } = req.body;

    // Validate required fields
    if (!phoneNumber) {
      res.status(400).json({ error: 'Bad request', message: 'phoneNumber is required' });
      return;
    }
    if (!callerName) {
      res.status(400).json({ error: 'Bad request', message: 'callerName is required' });
      return;
    }
    if (!context) {
      res.status(400).json({ error: 'Bad request', message: 'context is required' });
      return;
    }
    if (!tenantId) {
      res.status(400).json({ error: 'Bad request', message: 'tenantId is required' });
      return;
    }
    if (!timezone) {
      res.status(400).json({ error: 'Bad request', message: 'timezone is required' });
      return;
    }
    if (utcOffset === undefined || utcOffset === null) {
      res.status(400).json({ error: 'Bad request', message: 'utcOffset is required' });
      return;
    }
    if (!barrierxUserId) {
      res.status(400).json({ error: 'Bad request', message: 'barrierxUserId is required' });
      return;
    }
    if (!callPurpose) {
      res.status(400).json({ error: 'Bad request', message: 'callPurpose is required' });
      return;
    }
    if (!callbackUrl) {
      res.status(400).json({ error: 'Bad request', message: 'callbackUrl is required' });
      return;
    }

    // Validate callPurpose enum
    const validCallPurposes = ['FOLLOW_UP', 'RE_ENGAGEMENT', 'PRE_MEETING', 'INFO_GATHERING'];
    if (!validCallPurposes.includes(callPurpose)) {
      res.status(400).json({
        error: 'Bad request',
        message: `callPurpose must be one of: ${validCallPurposes.join(', ')}`,
        received: callPurpose
      });
      return;
    }

    // Validate callbackUrl is HTTPS
    try {
      const url = new URL(callbackUrl);
      if (url.protocol !== 'https:') {
        res.status(400).json({
          error: 'Bad request',
          message: 'callbackUrl must use HTTPS protocol',
          received: callbackUrl
        });
        return;
      }
    } catch (error) {
      res.status(400).json({
        error: 'Bad request',
        message: 'callbackUrl must be a valid URL',
        received: callbackUrl
      });
      return;
    }

    // Calling hours guard: 08:00–18:00 in prospect's timezone
    const nowUtc = new Date();
    const prospectHour = nowUtc.getUTCHours() + Number(utcOffset);
    const normalizedHour = ((prospectHour % 24) + 24) % 24;

    if (normalizedHour < 8 || normalizedHour >= 18) {
      // Calculate next available window (08:00 in prospect's timezone)
      const retryAt = new Date(nowUtc);
      if (normalizedHour >= 18) {
        // After 18:00 — next window is tomorrow 08:00
        retryAt.setUTCDate(retryAt.getUTCDate() + 1);
      }
      retryAt.setUTCHours(8 - Number(utcOffset), 0, 0, 0);

      res.status(422).json({
        error: 'Outside calling hours',
        message: `Calls are only allowed between 08:00–18:00 in the prospect's timezone (${timezone}). Current local time: ${normalizedHour}:00.`,
        retryAfter: retryAt.toISOString(),
        prospectLocalHour: normalizedHour,
        allowedWindow: '08:00–18:00',
      });
      return;
    }

    // Tenant concurrency limit: max 5 concurrent REX calls per tenant
    const redis = await getRedisClient();
    if (redis) {
      const concurrencyKey = REX_CONCURRENCY_KEY(tenantId);
      const currentCount = parseInt(await redis.get(concurrencyKey) || '0', 10);

      if (currentCount >= REX_MAX_CONCURRENT_CALLS) {
        res.setHeader('Retry-After', '30');
        res.status(429).json({
          error: 'Too many concurrent calls',
          message: `Tenant "${tenantId}" has reached the maximum of ${REX_MAX_CONCURRENT_CALLS} concurrent calls. Please wait for active calls to complete.`,
          currentConcurrency: currentCount,
          maxConcurrency: REX_MAX_CONCURRENT_CALLS,
        });
        return;
      }

      // 24h cooldown per phone number
      const cooldownKey = REX_COOLDOWN_KEY(phoneNumber);
      const lastCalledAt = await redis.get(cooldownKey);

      if (lastCalledAt) {
        const cooldownExpires = new Date(parseInt(lastCalledAt, 10) + REX_COOLDOWN_TTL * 1000);
        res.setHeader('Retry-After', Math.ceil((cooldownExpires.getTime() - Date.now()) / 1000).toString());
        res.status(429).json({
          error: 'Phone number cooldown active',
          message: `Phone number ${phoneNumber} was called within the last 24 hours. Please wait before calling again.`,
          lastCalledAt: new Date(parseInt(lastCalledAt, 10)).toISOString(),
          retryAfter: cooldownExpires.toISOString(),
        });
        return;
      }
    }

    // Look up user by barrierxUserId
    const user = await prisma.user.findUnique({
      where: { barrierxUserId },
      select: { id: true, email: true, name: true, barrierxUserId: true }
    });

    if (!user) {
      res.status(404).json({ error: 'User not found', message: `No user found with barrierxUserId: ${barrierxUserId}` });
      return;
    }

    const payload: RexCallPayload = {
      phoneNumber,
      callerName,
      context,
      tenantId,
      timezone,
      utcOffset: Number(utcOffset),
      callPurpose,
      gatheringGoals,
      escalationId,
      maxDurationSeconds,
    };

    // Trigger the ElevenLabs call
    const result = await triggerRexCall(payload);

    // Increment tenant concurrency counter + set phone cooldown
    if (redis) {
      const concurrencyKey = REX_CONCURRENCY_KEY(tenantId);
      await redis.incr(concurrencyKey);
      await redis.expire(concurrencyKey, REX_CONCURRENCY_TTL);

      const cooldownKey = REX_COOLDOWN_KEY(phoneNumber);
      await redis.set(cooldownKey, Date.now().toString(), { EX: REX_COOLDOWN_TTL });
    }

    // Create call log entry immediately
    await loggingService.logCallInitiation({
      callType: 'REX',
      callDirection: 'OUTBOUND',
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      barrierxUserId: user.barrierxUserId,
      tenantSlug: tenantId,
      dealId: dealId || null, // Use null if dealId is not provided
      dealName: dealId ? `Deal ${dealId}` : 'External Call (no deal)',
      meetingId: null, // REX calls are not tied to meetings
      meetingTitle: null,
      phoneNumber,
      ownerName: callerName,
      agentId: result.dynamicVariables?.call_type || 'REX',
      triggerSource: 'API',
      conversationId: result.conversationId,
      callSid: result.callSid,
      callPurpose,
      context,
      gatheringGoals,
      escalationId,
      callbackUrl,
      maxDurationSeconds,
      dynamicVariables: {
        ...result.dynamicVariables,
        api_key_service: req.service?.name,
        api_key_id: req.service?.id,
      },
    });

    console.log(`✅ REX call initiated and logged for user ${user.email}`);

    res.status(200).json({
      success: true,
      message: 'Call initiated successfully',
      data: {
        conversationId: result.conversationId,
        callSid: result.callSid,
        estimatedCallbackIn: '2-5 minutes',
      },
    });
  } catch (error: any) {
    console.error('❌ REX call trigger error:', error.response?.data || error.message);

    // Log error
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'externalCallsController.triggerCall',
      message: error.message || 'Failed to trigger REX call',
      stack: error.stack,
      endpoint: req.path,
      method: req.method,
      requestData: req.body,
    });

    // Detect ElevenLabs unavailability (network errors, 5xx, timeouts)
    const status = error.response?.status;
    const isElevenLabsDown = !error.response // network/timeout error
      || (status >= 500 && status < 600) // ElevenLabs 5xx
      || error.code === 'ECONNABORTED' // timeout
      || error.code === 'ECONNREFUSED';

    if (isElevenLabsDown) {
      res.setHeader('Retry-After', '60');
      res.status(503).json({
        error: 'Service unavailable',
        message: 'Voice call provider (ElevenLabs) is currently unavailable. Please retry later.',
        retryAfter: new Date(Date.now() + 60000).toISOString(),
      });
      return;
    }

    res.status(500).json({
      error: 'Internal server error',
      message: error.message || 'Failed to initiate call',
    });
  }
};

/**
 * Decrement the tenant concurrency counter when a REX call ends.
 * Called from webhookController when a REX call completes.
 */
export const decrementRexConcurrency = async (tenantId: string): Promise<void> => {
  try {
    const redis = await getRedisClient();
    if (!redis) return;

    const key = REX_CONCURRENCY_KEY(tenantId);
    const current = parseInt(await redis.get(key) || '0', 10);
    if (current > 0) {
      await redis.decr(key);
    }
  } catch (error) {
    console.error('⚠️ Failed to decrement REX concurrency counter:', error);
  }
};
