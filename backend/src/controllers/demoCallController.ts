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
    const { phoneNumber, clientName, message, tenantSlug: requestedTenantSlug } = req.body;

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
      select: { id: true, name: true, email: true, tenantSlug: true, barrierxUserId: true, role: true },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const adminName = user.name || req.user?.email || 'Super Admin';
    const isSuperAdmin = user.role === 'SUPER_ADMIN' || req.user?.role === 'SUPER_ADMIN';

    // Tenant is sourced directly from the authenticated user (or an authorized requested tenant)
    // Fail closed: never silently fall back to an implicit 'default'
    const resolvedTenantSlug = (typeof requestedTenantSlug === 'string' && requestedTenantSlug.trim())
      ? requestedTenantSlug.trim()
      : (user.tenantSlug || req.user?.tenantSlug);

    if (!resolvedTenantSlug) {
      res.status(400).json({
        error: 'Tenant context is required to initiate demo calls. The authenticated user does not have an assigned tenant.',
      });
      return;
    }

    // Tenant authorization check
    if (requestedTenantSlug && requestedTenantSlug.trim() !== user.tenantSlug) {
      if (!isSuperAdmin) {
        res.status(403).json({
          error: 'Forbidden: You do not have permission to initiate demo calls for another tenant',
        });
        return;
      }

      // Verify that the requested tenant exists in the system
      const tenantExists = await prisma.user.findFirst({
        where: { tenantSlug: resolvedTenantSlug },
        select: { id: true },
      });

      if (!tenantExists) {
        res.status(400).json({
          error: `Invalid tenant: Tenant '${resolvedTenantSlug}' does not exist`,
        });
        return;
      }
    }

    const tenantSlug = resolvedTenantSlug;

    const trimmedPhone = phoneNumber.trim();
    const trimmedClientName = clientName.trim();
    const trimmedMessage = typeof message === 'string' && message.trim() ? message.trim() : undefined;

    // Step 1: Create CallLog record BEFORE calling ElevenLabs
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
      phoneNumber: trimmedPhone,
      agentId: config.elevenlabs.demoAgentId,
      triggerSource: 'MANUAL',
      triggerUserId: user.id,
      dynamicVariables: {
        client_name: trimmedClientName,
        admin_name: adminName,
        tenant_id: tenantSlug,
        tenant_slug: tenantSlug,
        call_type: 'AGENTX_DEMO',
        is_demo_call: 'true',
        ...(trimmedMessage ? { message: trimmedMessage } : {}),
      },
    });

    if (!callLog) {
      res.status(500).json({ error: 'Failed to record call initiation in database' });
      return;
    }

    // Step 2: Trigger ElevenLabs Outbound Call with callLogId in dynamic variables
    try {
      const result = await triggerDemoCall({
        phoneNumber: trimmedPhone,
        clientName: trimmedClientName,
        message: trimmedMessage,
        adminName,
        tenantSlug,
        callLogId: callLog.id,
      });

      // Step 3: Update CallLog with conversationId and callSid upon successful dispatch
      await loggingService.updateCallLogById(callLog.id, {
        conversationId: result.conversationId,
        callSid: result.callSid,
        dynamicVariables: result.dynamicVariables,
      });

      res.status(200).json({
        success: true,
        message: 'Demo call initiated successfully',
        conversationId: result.conversationId,
        callSid: result.callSid,
        callLogId: callLog.id,
      });
    } catch (callError: any) {
      console.error('❌ Error calling ElevenLabs for demo call:', callError.response?.data || callError.message);
      const errorDetails = callError.response?.data?.detail?.message || callError.response?.data || callError.message;
      const failureReason = typeof errorDetails === 'string' ? errorDetails : JSON.stringify(errorDetails);

      // Step 4: If ElevenLabs call fails, mark the existing CallLog record as FAILED
      await loggingService.updateCallLogById(callLog.id, {
        status: 'FAILED',
        failureReason,
        completedAt: new Date(),
      });

      res.status(500).json({
        error: 'Failed to initiate demo call with ElevenLabs',
        details: errorDetails,
        callLogId: callLog.id,
      });
    }
  } catch (error: any) {
    console.error('❌ Error in initiateDemoCall handler:', error.response?.data || error.message);
    const errorDetails = error.response?.data?.detail?.message || error.response?.data || error.message;
    res.status(500).json({
      error: 'Internal server error while processing demo call',
      details: errorDetails,
    });
  }
};
