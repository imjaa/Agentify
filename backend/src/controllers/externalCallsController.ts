import { Response } from 'express';
import { ServiceAuthRequest } from '../middlewares/serviceAuth';
import { triggerRexCall, RexCallPayload } from '../services/rexCallService';
import * as loggingService from '../services/loggingService';
import prisma from '../config/database';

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
      dealId 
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
    };

    // Trigger the ElevenLabs call
    const result = await triggerRexCall(payload);

    // Create call log entry immediately
    await loggingService.logCallInitiation({
      callType: 'REX',
      callDirection: 'OUTBOUND',
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      barrierxUserId: user.barrierxUserId,
      tenantSlug: tenantId,
      dealId: dealId || 'N/A', // Use 'N/A' if dealId is not provided
      dealName: dealId ? `Deal ${dealId}` : 'External Call (no deal)',
      meetingId: null, // REX calls are not tied to meetings
      meetingTitle: null,
      phoneNumber,
      ownerName: callerName,
      agentId: result.dynamicVariables?.call_type || 'REX',
      triggerSource: 'API',
      conversationId: result.conversationId,
      callSid: result.callSid,
      dynamicVariables: {
        ...result.dynamicVariables,
        api_key_service: req.service?.name,
        api_key_id: req.service?.id,
        context: context,
        caller_name: callerName,
      },
    });

    console.log(`✅ REX call initiated and logged for user ${user.email}`);

    res.status(200).json({
      success: true,
      message: 'Call initiated successfully',
      data: {
        conversationId: result.conversationId,
        callSid: result.callSid,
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

    res.status(500).json({
      error: 'Internal server error',
      message: error.message || 'Failed to initiate call',
    });
  }
};
