import { Response } from 'express';
import { ServiceAuthRequest } from '../middlewares/serviceAuth';
import { triggerRexCall, RexCallPayload } from '../services/rexCallService';

export const triggerCall = async (req: ServiceAuthRequest, res: Response): Promise<void> => {
  try {
    const { phoneNumber, callerName, context, tenantId, timezone, utcOffset } = req.body;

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

    const payload: RexCallPayload = {
      phoneNumber,
      callerName,
      context,
      tenantId,
      timezone,
      utcOffset: Number(utcOffset),
    };

    const result = await triggerRexCall(payload);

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
    res.status(500).json({
      error: 'Internal server error',
      message: error.message || 'Failed to initiate call',
    });
  }
};
