import { Response } from 'express';
import { AuthRequest } from '../middlewares/auth';
import { prisma } from '../config/database';
import { triggerDemoCall } from '../services/demoCallService';
import * as loggingService from '../services/loggingService';
import { config } from '../config/env';

/**
 * Controller to initiate an AgentX Demo call to a prospect / client number.
 * Accessible strictly by SUPER_ADMIN.
 */
export const initiateDemoCall = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { phoneNumber, clientName, message } = req.body;

    if (!phoneNumber || typeof phoneNumber !== 'string' || !phoneNumber.trim()) {
      res.status(400).json({ error: 'Phone number is required' });
      return;
    }

    if (!clientName || typeof clientName !== 'string' || !clientName.trim()) {
      res.status(400).json({ error: 'Client name is required' });
      return;
    }

    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, tenantSlug: true, barrierxUserId: true },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const adminName = user.name || req.user?.email || 'Super Admin';
    const tenantSlug = user.tenantSlug || req.user?.tenantSlug || 'default';

    // Trigger ElevenLabs Outbound Call
    const result = await triggerDemoCall({
      phoneNumber: phoneNumber.trim(),
      clientName: clientName.trim(),
      message: typeof message === 'string' ? message.trim() : undefined,
      adminName,
      tenantSlug,
    });

    // Log call initiation immediately
    const callLog = await loggingService.logCallInitiation({
      callType: 'AGENTX_DEMO',
      callDirection: 'OUTBOUND',
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      barrierxUserId: user.barrierxUserId,
      tenantSlug,
      dealId: null,
      dealName: 'Unknown Deal',
      meetingId: null,
      meetingTitle: null,
      phoneNumber: phoneNumber.trim(),
      agentId: config.elevenlabs.demoAgentId,
      triggerSource: 'MANUAL',
      triggerUserId: user.id,
      conversationId: result.conversationId,
      callSid: result.callSid,
      dynamicVariables: result.dynamicVariables,
    });

    res.status(200).json({
      success: true,
      message: 'Demo call initiated successfully',
      conversationId: result.conversationId,
      callSid: result.callSid,
      callLogId: callLog?.id,
    });
  } catch (error: any) {
    console.error('❌ Error initiating demo call:', error.response?.data || error.message);
    const errorDetails = error.response?.data?.detail?.message || error.response?.data || error.message;
    res.status(500).json({
      error: 'Failed to initiate demo call',
      details: errorDetails,
    });
  }
};
