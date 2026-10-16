import { Request, Response } from 'express';
import { writeFile } from 'fs/promises';
import { join } from 'path';
import axios from 'axios';
import * as barrierxService from '../services/barrierxService';
import { config } from '../config/env';
import { verifyElevenLabsSignature } from '../utils/webhookVerification';
import { CLIENT_RENEG_LIMIT } from 'tls';
import { handleCallInitiationFailure, markCallAsSuccessful } from '../services/callRetryService';
import * as loggingService from '../services/loggingService';
import prisma from '../config/database';
import { CallStatus } from '@prisma/client';
import { decrementRexConcurrency } from './externalCallsController';

export const handleElevenLabsWebhook = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n📞 Received ElevenLabs webhook');
    console.log('⏰ Time:', new Date().toISOString());

    // Signature verification DISABLED for testing
    // TODO: Re-enable when ready for production
    // const signature = (req.headers['elevenlabs-signature'] || 
    //   req.headers['Elevenlabs-Signature']) as string;
    // const isValid = verifyElevenLabsSignature(
    //   signature,
    //   req.body,
    //   config.elevenlabs.webhookSecret
    // );
    // if (!isValid) {
    //   console.log('❌ Webhook signature verification failed');
    //   res.status(401).json({ error: 'Invalid signature' });
    //   return;
    // }

    const { type, event_timestamp, data } = req.body;

    // Handle call initiation failures (for retry logic)
    // ElevenLabs sends 'call_initiation_failure' (without trailing 'd')
    if (type === 'call_initiation_failure') {
      console.log(`\n📞 Call initiation FAILED webhook received`);
      console.log(`   ❌ Failure Reason: ${data?.failure_reason || 'Unknown'}`);
      console.log(`   📞 Phone: ${data?.metadata?.phone_call?.external_number || data?.phone_number || 'Unknown'}`);
      console.log(`   🤖 Agent ID: ${data?.agent_id}`);
      console.log(`   📋 Webhook structure - Type: ${type}, Has data: ${!!data}, Has metadata: ${!!data?.metadata}`);

      // Save failure webhook for debugging
      try {
        const filePath = join(__dirname, '../../webhooks', 'elevenlabs-call-failure-latest.json');
        await writeFile(filePath, JSON.stringify(req.body, null, 2), 'utf-8');
        console.log(`   💾 Failure webhook saved to: elevenlabs-call-failure-latest.json`);
      } catch (saveError) {
        console.error('   ⚠️  Failed to save failure webhook:', saveError);
      }

      const failureDynamicVars = data?.conversation_initiation_client_data?.dynamic_variables || data?.dynamic_variables || {};
      const failureCallLogId = failureDynamicVars.call_log_id || failureDynamicVars.callLogId;
      const callSid = data?.metadata?.phone_call?.call_sid || data?.call_sid;
      const conversationId = data?.conversation_id || data?.metadata?.conversation_id;
      const phoneNumber = data?.metadata?.phone_call?.external_number || data?.phone_number || data?.to_number;
      const failureReason = data?.failure_reason || 'call_initiation_failure';
      const completedAt = event_timestamp ? new Date(event_timestamp * 1000) : new Date();

      const failureStatus: CallStatus = 
        data?.failure_reason === 'no-answer' ? 'NO_ANSWER' : 
        data?.failure_reason === 'busy' ? 'BUSY' : 
        'FAILED';

      let isDemoFailure = 
        data?.agent_id === config.elevenlabs.demoAgentId || 
        failureDynamicVars.call_type === 'AGENTX_DEMO' ||
        failureDynamicVars.is_demo_call === 'true';

      let resolvedCallLogId = failureCallLogId;
      let logUpdated = false;

      const failureUpdate = {
        status: failureStatus,
        failureReason,
        completedAt,
        webhookData: req.body,
      };

      // Priority 1: Primary key call_log_id from dynamic variables
      if (failureCallLogId) {
        const updated = await loggingService.updateCallLogById(failureCallLogId, failureUpdate);
        if (updated) {
          logUpdated = true;
          if (updated.callType === 'AGENTX_DEMO') {
            isDemoFailure = true;
          }
          console.log(`   ✅ Updated CallLog by ID: ${failureCallLogId}`);
        }
      }

      // Priority 2: Call SID (if call_log_id was absent or update failed)
      if (!logUpdated && callSid) {
        const matchingLog = await prisma.callLog.findFirst({
          where: { callSid },
        });
        if (matchingLog) {
          resolvedCallLogId = matchingLog.id;
          if (matchingLog.callType === 'AGENTX_DEMO') {
            isDemoFailure = true;
          }
          await loggingService.updateCallLogById(matchingLog.id, failureUpdate);
          logUpdated = true;
          console.log(`   ✅ Matched and updated CallLog by callSid: ${callSid} (${matchingLog.id})`);
        }
      }

      // Priority 3: Conversation ID fallback
      if (!logUpdated && conversationId) {
        const matchingLog = await prisma.callLog.findFirst({
          where: { conversationId },
        });
        if (matchingLog) {
          resolvedCallLogId = matchingLog.id;
          if (matchingLog.callType === 'AGENTX_DEMO') {
            isDemoFailure = true;
          }
          await loggingService.updateCallLogById(matchingLog.id, failureUpdate);
          logUpdated = true;
          console.log(`   ✅ Matched and updated CallLog by conversationId: ${conversationId} (${matchingLog.id})`);
        }
      }

      // Priority 4: Scoped fallback for demo calls or recently initiated calls
      // If dynamic variables and IDs were missing/stripped, match most recent INITIATED call in last 15 min
      if (!logUpdated && phoneNumber) {
        try {
          const matchingLog = await prisma.callLog.findFirst({
            where: {
              phoneNumber,
              ...(isDemoFailure ? { callType: 'AGENTX_DEMO' } : {}),
              status: 'INITIATED',
              createdAt: {
                gte: new Date(Date.now() - 15 * 60 * 1000), // last 15 minutes
              },
            },
            orderBy: {
              createdAt: 'desc',
            },
          });

          if (matchingLog) {
            resolvedCallLogId = matchingLog.id;
            if (matchingLog.callType === 'AGENTX_DEMO') {
              isDemoFailure = true;
            }
            await loggingService.updateCallLogById(matchingLog.id, {
              ...failureUpdate,
              ...(conversationId ? { conversationId } : {}),
              ...(callSid ? { callSid } : {}),
            });
            logUpdated = true;
            console.log(`   ✅ Matched and updated recent initiated CallLog ${matchingLog.id} for phone ${phoneNumber}`);
          }
        } catch (findErr) {
          console.error('   ⚠️ Error finding matching initiated call log:', findErr);
        }
      }

      if (!logUpdated) {
        console.warn(`   ⚠️ Could not resolve CallLog record for failed call to phone: ${phoneNumber || 'unknown'}`);
      }

      // Process retry logic (only for automated meeting calls, strictly never for demo calls)
      if (!isDemoFailure) {
        await handleCallInitiationFailure(req.body);
      } else {
        console.log('   ℹ️  Skipping meeting retry queue for AGENTX_DEMO call');
      }

      // Log the webhook
      await loggingService.logWebhook({
        webhookType: 'ELEVENLABS_CALL',
        eventType: 'call_initiation_failure',
        agentId: data?.agent_id,
        status: 'SUCCESS',
        payload: req.body,
      });

      if (phoneNumber && data?.agent_id) {
        await loggingService.logActivity({
          activityType: 'WEBHOOK_RECEIVED',
          status: 'SUCCESS',
          metadata: {
            webhookType: 'call_initiation_failure',
            failureReason: data?.failure_reason,
            phoneNumber,
            callLogId: resolvedCallLogId,
          },
        });
      }

      res.status(200).json({
        received: true,
        type: 'call_initiation_failure',
        failure_reason: data?.failure_reason,
        retry_enabled: config.callRetry.enabled,
      });
      return;
    }

    if (!data) {
      res.status(400).json({ error: 'Invalid webhook payload' });
      return;
    }

    // Extract key information from webhook
    const conversationId = data.conversation_id;
    const agentId = data.agent_id;
    const status = data.status;

    // Determine call type based on agent ID or dynamic variables
    const isPreMeetingCall = agentId === config.elevenlabs.preAgentId;
    const isPostMeetingCall = agentId === config.elevenlabs.postAgentId;
    const dynamicCallType = data.conversation_initiation_client_data?.dynamic_variables?.call_type;
    const isBarrierXInfoCall = agentId === config.elevenlabs.infoGatheringAgentId ||
      ['BARRIERX_INFO_GATHERING', 'LOST_DEAL_QUESTIONNAIRE', 'INACTIVITY_CHECK'].includes(dynamicCallType);
    const isNlWorkflowCall = agentId === config.elevenlabs.nlWorkflowAgentId ||
      dynamicCallType === 'NL_WORKFLOW';
    const isRexCall = agentId === config.elevenlabs.rexAgentId ||
      dynamicCallType === 'REX';
    const isAgentXDemoCall = agentId === config.elevenlabs.demoAgentId ||
      dynamicCallType === 'AGENTX_DEMO';

    const callType = isBarrierXInfoCall
      ? 'BARRIERX_INFO_GATHERING'
      : isNlWorkflowCall
        ? 'NL_WORKFLOW'
        : isRexCall
          ? 'REX'
          : isAgentXDemoCall
            ? 'AGENTX_DEMO'
            : isPreMeetingCall
              ? 'PRE-MEETING'
              : isPostMeetingCall
                ? 'POST-MEETING'
                : 'UNKNOWN';

    console.log(`📋 Type: ${type}`);
    console.log(`📋 Call Type: ${callType} 🎯`);
    console.log(`📋 Conversation ID: ${conversationId}`);
    console.log(`📋 Agent ID: ${agentId}`);
    console.log(`📋 Status: ${status}`);

    // ═══════════════════════════════════════════════════════════════
    // BARRIERX INFO GATHERING CALL HANDLER
    // ═══════════════════════════════════════════════════════════════
    // Handle various ElevenLabs webhook types for info gathering calls
    const isEndEvent = type === 'conversation.ended' ||
      type === 'post_call_transcription' ||
      type === 'call_ended' ||
      type === 'call_failed' ||
      status === 'failed' ||
      status === 'no-answer' ||
      status === 'busy';

    if (isBarrierXInfoCall && isEndEvent) {
      console.log('\n🎯 Processing BarrierX Info Gathering call...');
      console.log(`   Webhook type: ${type}`);
      console.log(`   Status: ${status}`);

      await handleBarrierXInfoGatheringWebhook(req.body);

      res.json({
        success: true,
        message: 'BarrierX info gathering webhook processed',
        callType: 'BARRIERX_INFO_GATHERING',
        conversationId,
      });
      return;
    }

    // ═══════════════════════════════════════════════════════════════
    // NL WORKFLOW CALL — update WorkflowCallOutcome status so the
    // scheduled engine's `waitForBatchCompletion` poll can progress.
    // Runs on end events only; we still fall through to the normal
    // webhook-processing logic below (logs, notes, etc.).
    // ═══════════════════════════════════════════════════════════════
    if (isNlWorkflowCall && isEndEvent) {
      try {
        await updateWorkflowOutcomeFromWebhook(req.body);
      } catch (err: any) {
        console.error('⚠️ Failed to update WorkflowCallOutcome from webhook:', err?.message || err);
      }

      // Phase 2 — fire-and-forget classification + (optional) BarrierX
      // write-back. Deliberately NOT awaited: the webhook must always
      // respond fast. Errors are logged inside the service.
      const { processOutcome: processWorkflowWriteBack } = await import(
        '../services/workflowWriteBackService.js'
      );
      processWorkflowWriteBack({ conversationId }).catch((err: any) => {
        console.error('⚠️ workflow write-back background task failed:', err?.message || err);
      });
    }

    // Save webhook payload to file (overwrite if exists)
    try {
      const fileName = isPreMeetingCall
        ? 'elevenlabs-pre-call-latest.json'
        : isPostMeetingCall
          ? 'elevenlabs-post-call-latest.json'
          : isAgentXDemoCall
            ? 'elevenlabs-demo-call-latest.json'
            : 'elevenlabs-unknown-call-latest.json';

      const filePath = join(__dirname, '../../webhooks', fileName);
      await writeFile(filePath, JSON.stringify(req.body, null, 2), 'utf-8');
      console.log(`💾 Webhook payload saved to: ${fileName}`);
    } catch (saveError) {
      console.error('⚠️  Failed to save webhook payload:', saveError);
      // Continue processing even if save fails
    }

    // Extract metadata
    const metadata = data.metadata || {};
    const callDuration = metadata.call_duration_secs || 0;
    const terminationReason = metadata.termination_reason || 'Unknown';
    const phoneCall = metadata.phone_call || {};
    const callSid = phoneCall.call_sid;
    const calledNumber = phoneCall.external_number || 'Unknown';

    console.log(`📞 Called Number: ${calledNumber}`);
    console.log(`⏱️  Duration: ${callDuration} seconds`);
    console.log(`🔚 Termination: ${terminationReason}`);

    // Extract analysis
    const analysis = data.analysis || {};
    const callSuccessful = analysis.call_successful || 'unknown';
    const transcriptSummary = analysis.transcript_summary || 'No summary available';
    const callSummaryTitle = analysis.call_summary_title || 'Call Summary';

    console.log(`✅ Call Success: ${callSuccessful}`);
    console.log(`📝 Summary: ${transcriptSummary.substring(0, 100)}...`);

    // Extract dynamic variables (contains dealId and other context)
    const dynamicVariables = data.conversation_initiation_client_data?.dynamic_variables || {};
    const dealId = dynamicVariables.dealId || dynamicVariables.deal_id;
    const customerName = dynamicVariables.customer_name;
    const tenantSlug = dynamicVariables.tenant_slug || dynamicVariables.tenant_id;
    const hubspotOwnerId = dynamicVariables.hubspot_owner_id;
    const isInboundCall = dynamicVariables.is_inbound_call === 'true';

    console.log(`💼 Deal ID: ${dealId}`);
    console.log(`👤 Customer: ${customerName}`);
    console.log(`🏢 Tenant Slug: ${tenantSlug}`);
    console.log(`👤 Owner ID: ${hubspotOwnerId}`);

    // Extract full transcript
    const transcript = data.transcript || [];
    const fullTranscript = transcript.map((entry: any) =>
      `${entry.role}: ${entry.message}`
    ).join('\n');

    // Check if voicemail was detected
    const voicemail = detectVoicemailFromWebhook(data);

    // Create note in HubSpot via BarrierX.
    //
    // NL-workflow calls skip this generic note path — the dedicated write-back
    // service (Phase 2) owns classification + note composition for workflows
    // and is gated behind `WORKFLOW_WRITEBACK_ENABLED`.
    if (isNlWorkflowCall) {
      console.log('⏭️  Skipping generic note creation for NL workflow — write-back service owns this.');
    } else if (voicemail.detected) {
      console.log(`ℹ️  Voicemail detected (${voicemail.reason}) — skipping note write to HubSpot via BarrierX.`);
    } else if (dealId && tenantSlug && hubspotOwnerId) {
      console.log('\n📝 Creating note in HubSpot via BarrierX...');

      const noteContent = `
=== ${callType} Call Summary ===
Title: ${callSummaryTitle}
Call Status: ${callSuccessful}
Duration: ${callDuration} seconds

Summary:
${transcriptSummary}

Conversation ID: ${conversationId}
Timestamp: ${new Date(event_timestamp * 1000).toISOString()}
      `.trim();

      const noteResult = await barrierxService.createNoteEngagement({
        tenantSlug: tenantSlug,
        dealId: dealId,
        ownerId: hubspotOwnerId,
        body: noteContent,
        timestamp: event_timestamp * 1000,
      });

      if (noteResult.success) {
        console.log(`✅ Note created successfully! Engagement ID: ${noteResult.engagementId}`);
      } else {
        console.error(`❌ Failed to create note: ${noteResult.error}`);
      }
    } else {
      console.log('⚠️  Missing required fields for note creation:');
      console.log(`   Deal ID: ${dealId || 'MISSING'}`);
      console.log(`   Tenant Slug: ${tenantSlug || 'MISSING'}`);
      console.log(`   Owner ID: ${hubspotOwnerId || 'MISSING'}`);
    }

    // Optional: Create contact if new contact info is detected
    // Optional: Update deal if needed

    // Mark call as successful to clear any pending retries
    if (calledNumber && agentId && type === 'conversation.ended') {
      markCallAsSuccessful(calledNumber, agentId);
    }

    await loggingService.logWebhook({
      webhookType: 'ELEVENLABS_CALL',
      eventType: type,
      conversationId: conversationId,
      agentId: agentId,
      tenantSlug: tenantSlug,
      hubspotOwnerId: hubspotOwnerId,
      status: 'SUCCESS',
      payload: req.body,
    });

    const finalCallStatus = (status === 'failed' || type === 'call_failed')
      ? ('FAILED' as const)
      : (status === 'no-answer')
        ? ('NO_ANSWER' as const)
        : (status === 'busy')
          ? ('BUSY' as const)
          : ('COMPLETED' as const);

    // Update call log with completion data
    const completionUpdate = {
      conversationId,
      status: finalCallStatus,
      completedAt: new Date(event_timestamp * 1000),
      duration: callDuration,
      callSuccessful: callSuccessful === 'success',
      transcriptSummary: transcriptSummary,
      failureReason: finalCallStatus !== 'COMPLETED' ? (terminationReason !== 'Unknown' ? terminationReason : status) : undefined,
      webhookData: req.body,
      ...(isInboundCall ? { callDirection: 'INBOUND' as const } : {}),
    };

    // Update call log with completion data
    // Priority 1: Primary key call_log_id from dynamic variables
    // Priority 2: Call SID (covers inbound calls created before conversationId exists)
    // Priority 3: Conversation ID fallback
    const callLogId = dynamicVariables.call_log_id || dynamicVariables.callLogId;

    let completionUpdated = false;
    if (callLogId) {
      const res = await loggingService.updateCallLogById(callLogId, completionUpdate);
      if (res) completionUpdated = true;
    }

    if (!completionUpdated && callSid) {
      const result = await loggingService.updateCallLogByCallSid(callSid, completionUpdate);
      if (result && result.count > 0) {
        completionUpdated = true;
      }
    }

    if (!completionUpdated && conversationId) {
      const result = await loggingService.updateCallLog(conversationId, completionUpdate);
      if (result && result.count > 0) {
        completionUpdated = true;
      }
    }

    // Fallback: If demo call completion wasn't matched above, match latest INITIATED demo call for calledNumber
    if (!completionUpdated && isAgentXDemoCall && calledNumber && calledNumber !== 'Unknown') {
      try {
        const matchingLog = await prisma.callLog.findFirst({
          where: {
            phoneNumber: calledNumber,
            callType: 'AGENTX_DEMO',
            status: 'INITIATED',
            createdAt: {
              gte: new Date(Date.now() - 15 * 60 * 1000),
            },
          },
          orderBy: {
            createdAt: 'desc',
          },
        });

        if (matchingLog) {
          await loggingService.updateCallLogById(matchingLog.id, {
            ...completionUpdate,
            ...(callSid ? { callSid } : {}),
            ...(conversationId ? { conversationId } : {}),
          });
          console.log(`   ✅ Matched and updated initiated demo CallLog ${matchingLog.id} on completion`);
        }
      } catch (err) {
        console.error('   ⚠️ Error in fallback demo call completion update:', err);
      }
    }

    // ═══════════════════════════════════════════════════════════════
    // REX CALL WEBHOOK CALLBACK
    // ═══════════════════════════════════════════════════════════════
    // Send callback to Rex when REX call completes
    if (isRexCall && isEndEvent && conversationId) {
      console.log('\n🔔 Sending REX call completion callback...');
      await sendRexCallbackNotification(conversationId, req.body);

      // Decrement tenant concurrency counter
      const rexTenantId = dynamicVariables.tenant_id || tenantSlug;
      if (rexTenantId) {
        await decrementRexConcurrency(rexTenantId);
      }
    }

    // Log note creation as CRM action — skipped for NL workflow calls and demo calls
    if (!isNlWorkflowCall && !isAgentXDemoCall && dealId && tenantSlug && hubspotOwnerId) {
      if (voicemail.detected) {
        await loggingService.logCrmAction({
          actionType: 'NOTE',
          conversationId: conversationId,
          dealId: dealId,
          tenantSlug: tenantSlug,
          ownerId: hubspotOwnerId,
          title: callSummaryTitle || 'Voicemail Detected',
          body: transcriptSummary,
          status: 'SKIPPED',
          errorMessage: 'Voicemail detected — skipped writing note to HubSpot',
        });
      } else {
        await loggingService.logCrmAction({
          actionType: 'NOTE',
          conversationId: conversationId,
          dealId: dealId,
          tenantSlug: tenantSlug,
          ownerId: hubspotOwnerId,
          title: callSummaryTitle,
          body: transcriptSummary,
          status: 'SUCCESS',
        });
      }
    }

    console.log('✅ Webhook processed successfully\n');

    res.json({
      success: true,
      message: 'Webhook processed successfully',
      callType,
      conversationId,
      dealId,
      noteCreated: !!dealId && !voicemail.detected,
    });

  } catch (error: any) {
    console.error('❌ Webhook processing error:', error);

    // Log error to database
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleElevenLabsWebhook',
      message: error.message || 'Failed to process ElevenLabs webhook',
      stack: error.stack,
      endpoint: req.path,
      method: req.method,
      requestData: {
        eventType: req.body?.type,
        conversationId: req.body?.data?.conversation_id,
        agentId: req.body?.data?.agent_id,
      },
    });

    res.status(500).json({
      error: 'Failed to process webhook',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

export const handleCreateContact = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n📇 Received create_contact command from ElevenLabs');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📋 Contact Data:', JSON.stringify(req.body, null, 2));

    const { name, title, company, email, phone } = req.body;

    console.log('\n📊 Extracted Fields:');
    console.log(`  Name: ${name || 'Not provided'}`);
    console.log(`  Title: ${title || 'Not provided'}`);
    console.log(`  Company: ${company || 'Not provided'}`);
    console.log(`  Email: ${email || 'Not provided'}`);
    console.log(`  Phone: ${phone || 'Not provided'}`);

    // TODO: Later, call barrierxService.createContact(req.body)
    // const result = await barrierxService.createContact({
    //   name,
    //   email,
    //   phone,
    //   company,
    // });

    res.json({
      success: true,
      message: 'Contact creation command received',
      contact: {
        name,
        title,
        company,
        email,
        phone,
      },
    });
  } catch (error: any) {
    console.error('❌ Create contact error:', error);

    // Log error to database
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'MEDIUM',
      source: 'webhookController.handleCreateContact',
      message: error.message || 'Failed to create contact',
      stack: error.stack,
      endpoint: req.path,
      method: req.method,
      requestData: req.body,
    });

    res.status(500).json({
      error: 'Failed to process create contact command',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

export const handleCreateNote = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n📝 Received create_note command from ElevenLabs');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📋 Note Data:', JSON.stringify(req.body, null, 2));

    const {
      hs_note_body,
      hs_timestamp,
      deal_id,
      hubspot_owner_id,
      tenant_slug
    } = req.body;

    console.log('\n📊 Extracted Fields:');
    console.log(`  Note Body: ${hs_note_body || 'Not provided'}`);
    console.log(`  Timestamp: ${hs_timestamp || 'Not provided'}`);
    console.log(`  Deal ID: ${deal_id || 'Not provided'}`);
    console.log(`  Owner ID: ${hubspot_owner_id || 'Not provided'}`);
    console.log(`  Tenant Slug: ${tenant_slug || 'Not provided'}`);

    // Validate required fields
    if (!deal_id || !hs_note_body || !hubspot_owner_id || !tenant_slug) {
      console.error('❌ Missing required fields');
      res.status(400).json({
        success: false,
        error: 'Missing required fields: deal_id, hs_note_body, hubspot_owner_id, tenant_slug',
        received: { deal_id, hs_note_body: !!hs_note_body, hubspot_owner_id, tenant_slug },
      });
      return;
    }

    // Create note in HubSpot via BarrierX
    console.log('🚀 Calling BarrierX to create note in HubSpot...');
    const result = await barrierxService.createNoteEngagement({
      tenantSlug: tenant_slug,
      dealId: deal_id,
      ownerId: hubspot_owner_id,
      body: hs_note_body,
      timestamp: hs_timestamp ? parseInt(hs_timestamp) : Date.now(),
    });

    if (result.success) {
      console.log(`✅ Note created successfully! Engagement ID: ${result.engagementId}`);

      // Log the CRM action
      await loggingService.logCrmAction({
        actionType: 'NOTE',
        dealId: deal_id,
        tenantSlug: tenant_slug,
        ownerId: hubspot_owner_id,
        entityId: result.engagementId,
        body: hs_note_body,
        status: 'SUCCESS',
        metadata: req.body,
      });

      // Log webhook
      await loggingService.logWebhook({
        webhookType: 'ELEVENLABS_TOOL',
        eventType: 'create_note',
        status: 'SUCCESS',
        payload: req.body,
        response: { engagementId: result.engagementId },
      });

      res.json({
        success: true,
        message: 'Note created in HubSpot via BarrierX',
        engagementId: result.engagementId,
        note: {
          hs_note_body,
          hs_timestamp,
          deal_id,
          hubspot_owner_id,
          tenant_slug,
        },
      });
    } else {
      console.error(`❌ Failed to create note: ${result.error}`);

      // Log the failed CRM action
      await loggingService.logCrmAction({
        actionType: 'NOTE',
        dealId: deal_id,
        tenantSlug: tenant_slug,
        ownerId: hubspot_owner_id,
        body: hs_note_body,
        status: 'FAILED',
        errorMessage: result.error,
        metadata: req.body,
      });

      res.status(500).json({
        success: false,
        error: result.error || 'Failed to create note in HubSpot',
        details: 'BarrierX API returned an error',
      });
    }
  } catch (error: any) {
    console.error('❌ Create note error:', error);

    // Log error to database
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleCreateNote',
      message: error.message || 'Failed to create note',
      stack: error.stack,
      endpoint: req.path,
      method: req.method,
      requestData: {
        dealId: req.body.deal_id,
        tenantSlug: req.body.tenant_slug,
        ownerId: req.body.hubspot_owner_id,
      },
    });

    res.status(500).json({
      success: false,
      error: 'Failed to process create note command',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

export const handleCreateMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n📅 Received create_meeting command from ElevenLabs');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📋 Meeting Data:', JSON.stringify(req.body, null, 2));

    const {
      deal_id,
      hubspot_owner_id,
      tenant_slug,
      hs_timestamp,
      hs_meeting_title,
      hs_meeting_start_time,
      hs_meeting_end_time,
      hs_meeting_body,
      hs_meeting_location,
      hs_meeting_outcome,
    } = req.body;

    console.log('\n📊 Extracted Fields:');
    console.log(`  Meeting Title: ${hs_meeting_title || 'Not provided'}`);
    console.log(`  Start Time: ${hs_meeting_start_time || 'Not provided'}`);
    console.log(`  End Time: ${hs_meeting_end_time || 'Not provided'}`);
    console.log(`  Deal ID: ${deal_id || 'Not provided'}`);
    console.log(`  Owner ID: ${hubspot_owner_id || 'Not provided'}`);
    console.log(`  Tenant Slug: ${tenant_slug || 'Not provided'}`);
    console.log(`  Body: ${hs_meeting_body || 'Not provided'}`);
    console.log(`  Location: ${hs_meeting_location || 'Not provided'}`);

    // Validate required fields
    if (!deal_id || !hs_meeting_title || !hs_meeting_start_time || !hs_meeting_end_time || !hubspot_owner_id || !tenant_slug) {
      console.error('❌ Missing required fields');
      res.status(400).json({
        success: false,
        error: 'Missing required fields: deal_id, hs_meeting_title, hs_meeting_start_time, hs_meeting_end_time, hubspot_owner_id, tenant_slug',
        received: {
          deal_id,
          hs_meeting_title: !!hs_meeting_title,
          hs_meeting_start_time: !!hs_meeting_start_time,
          hs_meeting_end_time: !!hs_meeting_end_time,
          hubspot_owner_id,
          tenant_slug
        },
      });
      return;
    }

    // Helper function to ensure ISO 8601 format with timezone
    const ensureTimezone = (time: string): string => {
      if (!time) return time;
      // If already has timezone (Z or +/- offset), return as is
      if (time.endsWith('Z') || time.includes('+') || time.match(/-\d{2}:\d{2}$/)) {
        return time;
      }
      // Add UTC timezone suffix
      return `${time}Z`;
    };

    // Format times to ensure HubSpot compatibility
    const formattedStartTime = ensureTimezone(hs_meeting_start_time);
    const formattedEndTime = ensureTimezone(hs_meeting_end_time);

    console.log(`  📅 Formatted Start Time: ${formattedStartTime}`);
    console.log(`  📅 Formatted End Time: ${formattedEndTime}`);

    // Validate that owner ID is numeric (HubSpot format, not UUID)
    if (!hubspot_owner_id || !/^\d+$/.test(hubspot_owner_id)) {
      console.error('❌ Invalid HubSpot owner ID format:', hubspot_owner_id);
      res.status(400).json({
        success: false,
        error: 'Invalid HubSpot owner ID: must be numeric',
        received: { hubspot_owner_id },
        expected_format: 'Numeric string (e.g., "84362397")',
        note: 'Do not use UUID format (e.g., "b7a7c13d-..."). Use the numeric HubSpot owner ID from dynamic variables.',
      });
      return;
    }

    // Validate that end time is after start time (no zero-duration meetings)
    const startMs = new Date(formattedStartTime).getTime();
    const endMs = new Date(formattedEndTime).getTime();
    const durationMinutes = (endMs - startMs) / 60000;

    if (durationMinutes <= 0) {
      console.error('❌ Invalid meeting duration: end time must be after start time');
      res.status(400).json({
        success: false,
        error: 'Invalid meeting duration: end time must be after start time',
        received: {
          start: formattedStartTime,
          end: formattedEndTime,
          durationMinutes: durationMinutes.toFixed(2),
        },
        note: 'HubSpot requires meetings to have a positive duration.',
      });
      return;
    }

    console.log(`  ✅ Validation passed: Duration is ${durationMinutes.toFixed(0)} minutes`);

    // Create meeting in HubSpot via BarrierX
    console.log('🚀 Calling BarrierX to create meeting in HubSpot...');
    const result = await barrierxService.createMeetingEngagement({
      tenantSlug: tenant_slug,
      dealId: deal_id,
      ownerId: hubspot_owner_id,
      subject: hs_meeting_title,
      body: hs_meeting_body || `Meeting scheduled from ${formattedStartTime} to ${formattedEndTime}${hs_meeting_location ? ` at ${hs_meeting_location}` : ''}`,
      startTime: formattedStartTime,
      endTime: formattedEndTime,
      timestamp: hs_timestamp ? parseInt(hs_timestamp) : Date.now(),
    });

    if (result.success) {
      console.log(`✅ Meeting created successfully! Engagement ID: ${result.engagementId}`);
      res.json({
        success: true,
        message: 'Meeting created in HubSpot via BarrierX',
        engagementId: result.engagementId,
        meeting: {
          hs_timestamp,
          hs_meeting_title,
          hs_meeting_start_time,
          hs_meeting_end_time,
          deal_id,
          hubspot_owner_id,
          tenant_slug,
          hs_meeting_body,
          hs_meeting_location,
        },
      });
    } else {
      console.error(`❌ Failed to create meeting: ${result.error}`);
      res.status(500).json({
        success: false,
        error: result.error || 'Failed to create meeting in HubSpot',
        details: 'BarrierX API returned an error',
      });
    }
  } catch (error: any) {
    console.error('❌ Create meeting error:', error);

    // Log error to database
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleCreateMeeting',
      message: error.message || 'Failed to create meeting',
      stack: error.stack,
      endpoint: req.path,
      method: req.method,
      requestData: {
        dealId: req.body.deal_id,
        tenantSlug: req.body.tenant_slug,
        ownerId: req.body.hubspot_owner_id,
      },
    });

    res.status(500).json({
      success: false,
      error: 'Failed to process create meeting command',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

export const handleCreateTask = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n✅ Received create_task command from ElevenLabs');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📋 Task Data:', JSON.stringify(req.body, null, 2));

    const {
      deal_id,
      hubspot_owner_id,
      tenant_slug,
      hs_timestamp,
      hs_task_subject,
      hs_task_body,
      hs_task_type,
      hs_task_status,
      hs_task_priority,
    } = req.body;

    console.log('\n📊 Extracted Fields:');
    console.log(`  Task Subject: ${hs_task_subject || 'Not provided'}`);
    console.log(`  Due Date: ${hs_timestamp || 'Not provided'}`);
    console.log(`  Task Type: ${hs_task_type || 'TODO'}`);
    console.log(`  Priority: ${hs_task_priority || 'Not specified'}`);
    console.log(`  Status: ${hs_task_status || 'NOT_STARTED'}`);
    console.log(`  Deal ID: ${deal_id || 'Not provided'}`);
    console.log(`  Owner ID: ${hubspot_owner_id || 'Not provided'}`);
    console.log(`  Tenant Slug: ${tenant_slug || 'Not provided'}`);

    // Validate required fields
    if (!deal_id || !hs_task_subject || !hubspot_owner_id || !tenant_slug || !hs_timestamp) {
      console.error('❌ Missing required fields');
      res.status(400).json({
        success: false,
        error: 'Missing required fields: deal_id, hs_task_subject, hs_timestamp, hubspot_owner_id, tenant_slug',
        received: {
          deal_id,
          hs_task_subject: !!hs_task_subject,
          hs_timestamp: !!hs_timestamp,
          hubspot_owner_id,
          tenant_slug
        },
      });
      return;
    }

    // Convert ISO 8601 string to milliseconds timestamp
    let taskTimestamp: number;
    try {
      taskTimestamp = new Date(hs_timestamp).getTime();
      if (isNaN(taskTimestamp)) {
        throw new Error('Invalid timestamp format');
      }
    } catch (error: any) {
      console.error('❌ Invalid timestamp format:', hs_timestamp);

      // Log validation error
      await loggingService.logError({
        errorType: 'VALIDATION_ERROR',
        severity: 'LOW',
        source: 'webhookController.handleCreateTask.timestampValidation',
        message: `Invalid timestamp format: ${hs_timestamp}`,
        stack: error.stack,
        endpoint: req.path,
        method: req.method,
        requestData: { hs_timestamp, deal_id: req.body.deal_id },
      });

      res.status(400).json({
        success: false,
        error: 'Invalid timestamp format. Expected ISO 8601 format (e.g., 2025-12-23T10:00:00Z)',
        received: { hs_timestamp },
      });
      return;
    }

    // Create task in HubSpot via BarrierX
    console.log('🚀 Calling BarrierX to create task in HubSpot...');
    const result = await barrierxService.createTaskEngagement({
      tenantSlug: tenant_slug,
      dealId: deal_id,
      ownerId: hubspot_owner_id,
      subject: hs_task_subject,
      body: hs_task_body,
      timestamp: taskTimestamp,
      taskType: hs_task_type || 'TODO',
      status: hs_task_status || 'NOT_STARTED',
      priority: hs_task_priority,
    });

    if (result.success) {
      console.log(`✅ Task created successfully! Engagement ID: ${result.engagementId}`);

      // Log the CRM action
      await loggingService.logCrmAction({
        actionType: 'TASK',
        dealId: deal_id,
        tenantSlug: tenant_slug,
        ownerId: hubspot_owner_id,
        entityId: result.engagementId,
        title: hs_task_subject,
        body: hs_task_body,
        status: 'SUCCESS',
        metadata: req.body,
      });

      // Log webhook
      await loggingService.logWebhook({
        webhookType: 'ELEVENLABS_TOOL',
        eventType: 'create_task',
        status: 'SUCCESS',
        payload: req.body,
        response: { engagementId: result.engagementId },
      });

      res.json({
        success: true,
        message: 'Task created in HubSpot via BarrierX',
        engagementId: result.engagementId,
        task: {
          hs_task_subject,
          hs_timestamp,
          hs_task_type: hs_task_type || 'TODO',
          hs_task_status: hs_task_status || 'NOT_STARTED',
          hs_task_priority,
          deal_id,
          hubspot_owner_id,
          tenant_slug,
        },
      });
    } else {
      console.error(`❌ Failed to create task: ${result.error}`);

      // Log the failed CRM action
      await loggingService.logCrmAction({
        actionType: 'TASK',
        dealId: deal_id,
        tenantSlug: tenant_slug,
        ownerId: hubspot_owner_id,
        title: hs_task_subject,
        body: hs_task_body,
        status: 'FAILED',
        errorMessage: result.error,
        metadata: req.body,
      });

      res.status(500).json({
        success: false,
        error: result.error || 'Failed to create task in HubSpot',
        details: 'BarrierX API returned an error',
      });
    }
  } catch (error: any) {
    console.error('❌ Create task error:', error);

    // Log error to database
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleCreateTask',
      message: error.message || 'Failed to create task',
      stack: error.stack,
      endpoint: req.path,
      method: req.method,
      requestData: {
        dealId: req.body.deal_id,
        tenantSlug: req.body.tenant_slug,
        ownerId: req.body.hubspot_owner_id,
      },
    });

    res.status(500).json({
      success: false,
      error: 'Failed to process create task command',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

export const handleCreateDeal = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n💼 Received create_deal command from ElevenLabs');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📋 Deal Data:', JSON.stringify(req.body, null, 2));

    const {
      dealname,
      dealstage,
      pipeline,
      amount,
      closedate,
      hubspot_owner_id,
    } = req.body;

    console.log('\n📊 Extracted Fields:');
    console.log(`  Deal Name: ${dealname || 'Not provided'}`);
    console.log(`  Deal Stage: ${dealstage || 'Not provided'}`);
    console.log(`  Pipeline: ${pipeline || 'Not provided'}`);
    console.log(`  Amount: ${amount || 'Not provided'}`);
    console.log(`  Close Date: ${closedate || 'Not provided'}`);
    console.log(`  Owner ID: ${hubspot_owner_id || 'Not provided'}`);

    // TODO: Later, call barrierxService.createDeal() when BarrierX endpoint is ready
    // const result = await barrierxService.createDeal({
    //   dealName: dealname,
    //   stage: dealstage,
    //   pipeline: pipeline,
    //   amount: amount,
    //   closeDate: closedate,
    //   ownerId: hubspot_owner_id,
    // });

    res.json({
      success: true,
      message: 'Deal creation command received',
      deal: {
        dealname,
        dealstage,
        pipeline,
        amount,
        closedate,
        hubspot_owner_id,
      },
    });
  } catch (error: any) {
    console.error('❌ Create deal error:', error);

    // Log error to database
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleCreateDeal',
      message: error.message || 'Failed to create deal',
      stack: error.stack,
      endpoint: req.path,
      method: req.method,
      requestData: req.body,
    });

    res.status(500).json({
      error: 'Failed to process create deal command',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

/**
 * Handle Twilio Personalization Webhook for Inbound Calls
 * Called by ElevenLabs when someone calls back the Twilio number
 * Returns personalized context with FRESH data from BarrierX
 * 
 * Features:
 * - Detects voicemail vs real conversation
 * - Fetches current deal state + recent activities
 * - Differentiates between continuation, missed call, and voicemail
 */
export const handleTwilioPersonalizationWebhook = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n📞 ════════════════════════════════════════════════════');
    console.log('📞 INBOUND CALL - Twilio Personalization Webhook');
    console.log('📞 ════════════════════════════════════════════════════');

    const { caller_id, agent_id, called_number, call_sid } = req.body;

    console.log(`📱 Caller ID: ${caller_id}`);
    console.log(`🎯 Agent ID: ${agent_id}`);
    console.log(`📲 Called Number: ${called_number}`);
    console.log(`🆔 Twilio Call SID: ${call_sid}`);
    console.log(`⏰ Timestamp: ${new Date().toISOString()}`);

    const { prisma } = await import('../config/database.js');

    // Step 1: Find most recent post-meeting call
    // ⚡ OPTIMIZED: Only select fields we actually use (reduces data transfer)
    const recentCall = await prisma.callLog.findFirst({
      where: {
        phoneNumber: caller_id,
        callType: 'POST_CALL',
        initiatedAt: {
          gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) // Last 7 days
        }
      },
      select: {
        id: true,
        initiatedAt: true,
        status: true,
        dealId: true,
        dealName: true,
        transcriptSummary: true,
        webhookData: true,
        dynamicVariables: true,
        userId: true,
        userName: true,
        userEmail: true,
        meetingId: true,
        meetingTitle: true,
        ownerName: true,
      },
      orderBy: {
        initiatedAt: 'desc'
      }
    });

    // No recent context at all
    if (!recentCall) {
      console.log('⚠️  No recent post-meeting call found');
      console.log('📋 Returning generic greeting\n');

      res.json({
        type: 'conversation_initiation_client_data',
        dynamic_variables: {
          has_context: 'false',
          is_inbound_call: 'true',
        },
        conversation_config_override: {
          agent: {
            first_message: 'Hi! Thanks for calling. How can I help you today?'
          }
        }
      });
      return;
    }

    console.log(`\n✅ Found recent call from ${recentCall.initiatedAt.toLocaleString()}`);
    console.log(`   Status: ${recentCall.status}`);
    console.log(`   Deal: ${recentCall.dealName}`);

    // Step 2: Check if voicemail
    const { isVoicemailCall } = await import('../utils/formatters.js');
    const webhookData = recentCall.webhookData as any;
    const callDuration = webhookData?.metadata?.call_duration_secs || 0;
    const wasVoicemail = isVoicemailCall(
      recentCall.transcriptSummary,
      webhookData,
      callDuration
    );

    console.log(`   Voicemail: ${wasVoicemail ? 'Yes' : 'No'}`);

    // Step 3: Determine if TRUE continuation (real conversation, not voicemail)
    const isRealConversation =
      recentCall.status === 'COMPLETED' &&
      recentCall.transcriptSummary != null &&
      !wasVoicemail;

    console.log(`   Is Continuation: ${isRealConversation ? 'Yes' : 'No'}`);

    // Step 4: Extract deal identifiers
    let originalVars = recentCall.dynamicVariables as any;
    let dealId = originalVars?.deal_id;
    let tenantSlug = originalVars?.tenant_slug;

    // 🔥 FALLBACK: If dynamicVariables is null, extract from webhookData
    if (!dealId && recentCall.webhookData) {
      console.log('   ℹ️  dynamicVariables is null, checking webhookData...');
      const webhookData = recentCall.webhookData as any;
      const initData = webhookData?.data?.conversation_initiation_client_data?.dynamic_variables;

      if (initData) {
        console.log('   ✅ Found dynamicVariables in webhookData (fallback successful)');
        dealId = initData.deal_id || initData.dealId;
        tenantSlug = initData.tenant_slug;

        // Use all variables from webhookData
        originalVars = initData;
      }
    }

    if (!dealId || !tenantSlug) {
      console.log('⚠️  Missing deal_id or tenant_slug (checked both dynamicVariables and webhookData)');
      res.json({
        type: 'conversation_initiation_client_data',
        dynamic_variables: {
          has_context: 'false',
        },
        conversation_config_override: {
          agent: {
            first_message: 'Hi! Thanks for calling. How can I help you today?'
          }
        }
      });
      return;
    }

    // Step 5: Fetch FRESH deal data from BarrierX
    console.log(`\n🔄 Fetching fresh deal data from BarrierX...`);
    let dealContext;
    try {
      dealContext = await barrierxService.getDealContextForContinuation(tenantSlug, dealId);
    } catch (error: any) {
      console.error('❌ Failed to fetch deal context, using stale data');

      // Log deal context fetch failure (non-critical, we have fallback)
      await loggingService.logError({
        errorType: 'EXTERNAL_SERVICE',
        severity: 'MEDIUM',
        source: 'webhookController.handleTwilioPersonalizationWebhook.fetchDealContext',
        message: error.message || 'Failed to fetch fresh deal context for inbound call',
        stack: error.stack,
        requestData: {
          tenantSlug,
          dealId,
          callSid: req.body.call_sid,
        },
      });

      dealContext = null;
    }

    // Step 6: Build dynamic variables
    const deal = dealContext?.deal || {};
    const owner = deal.owner || {};

    // Get current time in owner's timezone
    const ownerTimezone = owner.timezone || originalVars?.current_timezone || 'UTC';
    const now = new Date();

    const currentDateLocal = now.toLocaleDateString('en-US', {
      timeZone: ownerTimezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });

    const currentTimeLocal = now.toLocaleTimeString('en-US', {
      timeZone: ownerTimezone,
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });

    const currentDayOfWeek = now.toLocaleDateString('en-US', {
      timeZone: ownerTimezone,
      weekday: 'long'
    });

    // Format fresh context using formatters
    const {
      formatRecentNotes,
      formatTasks,
      countOpenTasks,
      getTimeElapsed
    } = await import('../utils/formatters.js');

    const recentNotesText = dealContext
      ? formatRecentNotes(dealContext.recentNotes)
      : 'Unable to fetch recent notes';

    const openTasksList = dealContext
      ? formatTasks(dealContext.openTasks)
      : 'Unable to fetch tasks';

    const openTasksCount = dealContext
      ? countOpenTasks(dealContext.openTasks)
      : 0;

    const dynamicVariables = {
      // Fresh deal info
      deal_name: deal.dealName || originalVars?.deal_name,
      deal_stage: deal.stage || originalVars?.deal_stage,
      deal_amount: deal.amount?.toString() || originalVars?.deal_amount,
      close_date: deal.closeDate || originalVars?.close_date,

      // Owner info
      owner_name: owner.name || originalVars?.owner_name,
      owner_email: owner.email || originalVars?.owner_email,
      owner_phone: owner.phone || originalVars?.owner_phone,

      // Meeting context (pass to agent for inbound calls)
      meeting_id: recentCall.meetingId,
      meeting_title: recentCall.meetingTitle,

      // Fresh context from BarrierX
      recent_notes_summary: recentNotesText,
      open_tasks_list: openTasksList,
      open_tasks_count: openTasksCount.toString(),

      // Risks
      total_risk: deal.userDealRiskScores?.totalDealRisk?.toString() || '',
      champion_health: deal.championHealth?.toString() || '',

      // Context flags
      has_context: 'true',
      has_fresh_data: dealContext ? 'true' : 'false',
      is_continuation: isRealConversation ? 'true' : 'false',
      is_voicemail_left: wasVoicemail ? 'true' : 'false',
      is_missed_call_return: (!isRealConversation && !wasVoicemail) ? 'true' : 'false',
      is_inbound_call: 'true',

      // Previous call info
      last_call_date: recentCall.initiatedAt.toLocaleDateString(),
      last_call_time: recentCall.initiatedAt.toLocaleTimeString(),
      last_call_status: recentCall.status,
      last_call_summary: isRealConversation ? (recentCall.transcriptSummary || '') : '',
      time_since_last_call: getTimeElapsed(recentCall.initiatedAt),

      // CRM identifiers
      deal_id: dealId,
      tenant_slug: tenantSlug,
      hubspot_owner_id: owner.hubspotId || originalVars?.hubspot_owner_id,

      // Current time
      current_date_utc: now.toISOString().split('T')[0],
      current_time_utc: now.toISOString(),
      current_timezone: ownerTimezone,
      current_date_local: currentDateLocal,
      current_time_local: currentTimeLocal,
      current_day_of_week: currentDayOfWeek,
      current_timezone_offset: originalVars?.current_timezone_offset || '',
      current_timestamp_ms: now.getTime().toString(),
      current_datetime_utc: now.toISOString(),
    };

    // Step 7: Build customized first message based on scenario
    const ownerFirstName = (owner.name || originalVars?.owner_name || 'there').split(' ')[0];
    const dealName = dynamicVariables.deal_name;

    let firstMessage = '';
    if (isRealConversation) {
      // TRUE CONTINUATION
      firstMessage = `Hi ${ownerFirstName}! Following up on our conversation from ${dynamicVariables.last_call_date}. I see you have ${openTasksCount} outstanding task${openTasksCount === 1 ? '' : 's'} for the ${dealName} deal. Want to discuss?`;
    } else if (wasVoicemail) {
      // VOICEMAIL LEFT
      firstMessage = `Hi ${ownerFirstName}! Thanks for calling back. I left you a voicemail earlier about the ${dealName} deal. Do you have a few minutes to discuss the follow-up?`;
    } else {
      // MISSED CALL
      firstMessage = `Hi ${ownerFirstName}! Thanks for calling back. I tried reaching you earlier about the ${dealName} deal. Do you have time now?`;
    }

    const response = {
      type: 'conversation_initiation_client_data',
      dynamic_variables: dynamicVariables,
      conversation_config_override: {
        agent: {
          first_message: firstMessage
        }
      }
    };

    console.log('\n✅ Personalization response prepared');
    console.log(`   Continuation: ${isRealConversation}`);
    console.log(`   Fresh Data: ${!!dealContext}`);
    console.log(`   Open Tasks: ${openTasksCount}`);

    // Step 8: Log inbound call
    // Look up correct database userId by email (recentCall.userId might contain wrong ID from historical data)
    const dbUser = await prisma.user.findUnique({
      where: { email: recentCall.userEmail },
      select: { id: true },
    });

    await loggingService.logCallInitiation({
      callType: 'POST_CALL',
      callDirection: 'INBOUND',
      userId: dbUser?.id || recentCall.userId,
      userName: recentCall.userName,
      userEmail: recentCall.userEmail,
      tenantSlug: tenantSlug,
      dealId: recentCall.dealId,
      dealName: recentCall.dealName,
      meetingId: recentCall.meetingId,
      meetingTitle: recentCall.meetingTitle,
      phoneNumber: caller_id,
      ownerName: recentCall.ownerName ?? undefined,
      agentId: agent_id,
      triggerSource: 'WEBHOOK',
      conversationId: undefined,
      callSid: call_sid,
      dynamicVariables: response.dynamic_variables,
      parentCallId: recentCall.id,
    });

    console.log('📤 Sending response to ElevenLabs\n');
    res.json(response);

  } catch (error: any) {
    console.error('❌ Webhook error:', error);
    console.error('   Stack:', error instanceof Error ? error.stack : 'No stack trace');

    // Log critical inbound call error
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'CRITICAL',
      source: 'webhookController.handleTwilioPersonalizationWebhook',
      message: error.message || 'Failed to process inbound call personalization',
      stack: error.stack,
      endpoint: req.path,
      method: req.method,
      requestData: {
        callSid: req.body.call_sid,
        callerId: req.body.caller_id,
        agentId: req.body.agent_id,
      },
    });

    res.json({
      type: 'conversation_initiation_client_data',
      dynamic_variables: { has_context: 'false' },
      conversation_config_override: {
        agent: {
          first_message: 'Hi! Thanks for calling. How can I help you today?'
        }
      }
    });
  }
};

/**
 * Deterministic voicemail detection from the ElevenLabs post-call payload.
 *
 * The agent's built-in `voicemail_detection` tool leaves one or more of
 * these signals in the payload when a voicemail greeting is detected — we
 * match on any of them so later agent-config changes can't silently break
 * this detection.
 */
function detectVoicemailFromWebhook(data: any): { detected: boolean; reason?: string } {
  const metadata = data?.metadata || {};
  const terminationReason: string = (metadata.termination_reason || '').toLowerCase();

  // 1. ElevenLabs features_usage or direct voicemail_detection flag (most reliable)
  if (metadata?.features_usage?.voicemail_detection?.used === true) {
    return { detected: true, reason: 'features_usage.voicemail_detection.used=true' };
  }
  if (metadata?.voicemail_detection?.used === true) {
    return { detected: true, reason: 'voicemail_detection.used=true' };
  }

  // 2. Termination reason explicitly mentioning voicemail
  if (terminationReason.includes('voicemail')) {
    return { detected: true, reason: `termination_reason="${metadata.termination_reason}"` };
  }

  // 3. Tool calls in metadata or top-level payload
  const toolCalls: any[] = Array.isArray(metadata?.tool_calls)
    ? metadata.tool_calls
    : Array.isArray(data?.tool_calls)
      ? data.tool_calls
      : Array.isArray(data?.analysis?.tool_calls)
        ? data.analysis.tool_calls
        : [];
  for (const tc of toolCalls) {
    if (tc?.tool_name === 'voicemail_detection' && tc?.tool_has_been_called === true) {
      return { detected: true, reason: 'tool_calls.voicemail_detection' };
    }
  }

  // 4. Transcript entries containing voicemail_detection tool calls or results
  const transcript: any[] = Array.isArray(data?.transcript) ? data.transcript : [];
  for (const entry of transcript) {
    const hasToolCall =
      entry?.tool_calls?.some((tc: any) => tc?.tool_name === 'voicemail_detection') ||
      entry?.tool_results?.some((tr: any) => tr?.tool_name === 'voicemail_detection');
    if (hasToolCall) {
      return { detected: true, reason: 'transcript.tool_calls.voicemail_detection' };
    }
  }

  // 5. Analysis title explicitly flagged as voicemail
  const callSummaryTitle = (data?.analysis?.call_summary_title || '').toLowerCase();
  if (callSummaryTitle.includes('voicemail')) {
    return { detected: true, reason: 'call_summary_title contains voicemail' };
  }

  return { detected: false };
}

/**
 * Update `WorkflowCallOutcome` status + summary + transcript from an
 * NL-workflow end event. This is the Phase 1 "data capture" hook — it
 * persists everything the raw ElevenLabs payload carries. Classification
 * and write-back happen separately in Phase 2.
 *
 * Matches on conversationId (unique). If the record isn't found (race or
 * out-of-order webhooks), we fall back to `workflow_execution_id` +
 * target_phone/deal_id from dynamic_variables.
 *
 * Status mapping (no LLM):
 *   - voicemail signals present -> status COMPLETED, outcome VOICEMAIL
 *   - no-answer / busy / failed -> matching terminal + outcome set directly
 *   - otherwise                 -> COMPLETED (outcome left null for the
 *                                  Phase 2 classifier to fill)
 *
 * Non-LLM outcomes (VOICEMAIL / NO_ANSWER / BUSY / FAILED) also pre-set
 * `writeBackStatus: SKIPPED` so the Phase 2 service can skip them cheaply.
 */
async function updateWorkflowOutcomeFromWebhook(webhookData: any): Promise<void> {
  const data = webhookData.data || {};
  const conversationId = data.conversation_id as string | undefined;
  const metadata = data.metadata || {};
  const analysis = data.analysis || {};
  const callDuration = metadata.call_duration_secs || 0;
  const transcriptSummary = analysis.transcript_summary || '';
  const rawTranscript = data.transcript || [];
  const terminationReason: string = metadata.termination_reason || '';
  const callSid: string | undefined = metadata?.phone_call?.call_sid;
  const agentId: string | undefined = data.agent_id;
  const dynamicVars = data.conversation_initiation_client_data?.dynamic_variables || {};
  const executionId = dynamicVars.workflow_execution_id || dynamicVars.workflowExecutionId;

  const voicemail = detectVoicemailFromWebhook(data);
  const lowerTerm = terminationReason.toLowerCase();

  let nextStatus: 'COMPLETED' | 'FAILED' | 'NO_ANSWER' | 'BUSY';
  let directOutcome: 'VOICEMAIL' | 'NO_ANSWER' | 'BUSY' | 'FAILED' | null = null;

  if (voicemail.detected) {
    // Voicemail is a "successful" pickup from the network's perspective —
    // keep status COMPLETED but mark the outcome so write-back can skip.
    nextStatus = 'COMPLETED';
    directOutcome = 'VOICEMAIL';
  } else if (lowerTerm.includes('no_answer') || lowerTerm.includes('no answer') || data.status === 'no-answer') {
    nextStatus = 'NO_ANSWER';
    directOutcome = 'NO_ANSWER';
  } else if (lowerTerm.includes('busy') || data.status === 'busy') {
    nextStatus = 'BUSY';
    directOutcome = 'BUSY';
  } else if (data.status === 'failed' || lowerTerm.includes('failed')) {
    nextStatus = 'FAILED';
    directOutcome = 'FAILED';
  } else {
    nextStatus = 'COMPLETED';
    directOutcome = null; // Phase 2 classifier fills ACCEPTED/DECLINED/etc.
  }

  let record = null;
  if (conversationId) {
    record = await prisma.workflowCallOutcome.findUnique({ where: { conversationId } });
  }

  if (!record && executionId) {
    record = await prisma.workflowCallOutcome.findFirst({
      where: {
        executionId,
        targetPhone: dynamicVars.target_phone || dynamicVars.targetPhone || undefined,
        dealId: dynamicVars.deal_id || undefined,
        status: { notIn: ['COMPLETED', 'FAILED', 'NO_ANSWER', 'BUSY', 'CANCELLED'] },
      },
      orderBy: { initiatedAt: 'desc' },
    });
  }

  if (!record) {
    console.log(`   ⚠️ No WorkflowCallOutcome found for conversation=${conversationId} execution=${executionId}`);
    return;
  }

  // Build the update payload. We cast to `any` because the Prisma client
  // may not yet have been regenerated with the new `rawTranscript` column;
  // running `npx prisma generate` on deploy will restore full type safety.
  const updateData: any = {
    status: nextStatus,
    conversationId: conversationId || record.conversationId,
    callSid: callSid || record.callSid,
    agentId: agentId || record.agentId,
    completedAt: new Date(),
    duration: callDuration || record.duration,
    transcriptSummary: transcriptSummary || record.transcriptSummary,
    rawTranscript: Array.isArray(rawTranscript) && rawTranscript.length > 0
      ? JSON.parse(JSON.stringify(rawTranscript))
      : record.rawTranscript,
    answeredAt: callDuration > 0 ? new Date(Date.now() - callDuration * 1000) : record.answeredAt,
    // Back-fill identity / tenant metadata that may be missing on older rows.
    tenantName: record.tenantName || dynamicVars.tenant_name || record.tenantSlug || null,
    barrierxUserId: record.barrierxUserId || dynamicVars.barrierx_user_id || null,
  };

  if (directOutcome) {
    updateData.outcome = directOutcome;
    updateData.writeBackStatus = 'SKIPPED';
    updateData.writeBackAt = new Date();
  }

  if (nextStatus === 'FAILED' && !record.errorMessage) {
    updateData.errorMessage = terminationReason || 'Call failed without a termination reason';
  }

  await prisma.workflowCallOutcome.update({
    where: { id: record.id },
    data: updateData,
  });

  console.log(
    `   ✅ WorkflowCallOutcome ${record.id} → ${nextStatus}${directOutcome ? ` / ${directOutcome}` : ''} (conversation=${conversationId})${voicemail.detected ? ` [voicemail: ${voicemail.reason}]` : ''}`,
  );

  // Per-call activity log — mirrors the pre/post-call flow so dashboards
  // that filter by activityType can surface individual completions.
  try {
    await loggingService.logActivity({
      activityType: 'WORKFLOW_EXECUTION',
      status: nextStatus === 'COMPLETED' ? 'SUCCESS' : 'FAILED',
      userId: undefined,
      conversationId,
      dealId: record.dealId || undefined,
      tenantSlug: record.tenantSlug || undefined,
      metadata: JSON.parse(
        JSON.stringify({
          phase: 'post-call',
          executionId: record.executionId,
          outcomeId: record.id,
          outcome: directOutcome,
          voicemail: voicemail.detected,
          duration: callDuration,
          terminationReason,
        }),
      ),
    });
  } catch (e: any) {
    console.error('⚠️ Failed to log workflow activity:', e?.message || e);
  }
}

/**
 * Handle BarrierX Info Gathering Webhook
 * Processes completed info gathering calls and extracts structured answers
 * 
 * Questions asked:
 * 1. What are the quantified pain points for the client?
 * 2. Who is the champion?
 * 3. Who is the economic buyer?
 */
async function handleBarrierXInfoGatheringWebhook(webhookData: any): Promise<void> {
  const { prisma } = await import('../config/database.js');

  const data = webhookData.data || {};
  const conversationId = data.conversation_id;
  const analysis = data.analysis || {};
  const transcript = data.transcript || [];
  const metadata = data.metadata || {};
  const callDuration = metadata.call_duration_secs || 0;
  const transcriptSummary = analysis.transcript_summary || '';
  const terminationReason = metadata.termination_reason || '';

  // Determine if call was successful - check multiple indicators
  const wasAnswered = callDuration > 0;
  const isNoAnswer = terminationReason.toLowerCase().includes('no_answer') ||
    terminationReason.toLowerCase().includes('no answer') ||
    terminationReason.toLowerCase().includes('unanswered') ||
    data.status === 'no-answer';
  const isBusy = terminationReason.toLowerCase().includes('busy') || data.status === 'busy';
  const isFailed = terminationReason.toLowerCase().includes('failed') || data.status === 'failed';

  const callSuccessful = analysis.call_successful === 'success' && wasAnswered && !isNoAnswer && !isBusy && !isFailed;

  // Determine failure reason for logging
  let failureReason = '';
  if (!callSuccessful) {
    if (isNoAnswer) failureReason = 'No Answer';
    else if (isBusy) failureReason = 'Busy';
    else if (isFailed) failureReason = 'Failed';
    else if (!wasAnswered) failureReason = 'Not Answered (0 duration)';
    else failureReason = analysis.call_successful || 'Unknown';
  }

  console.log(`   📞 Conversation ID: ${conversationId}`);
  console.log(`   ⏱️  Duration: ${callDuration}s`);
  console.log(`   📱 Termination: ${terminationReason}`);
  console.log(`   ✅ Successful: ${callSuccessful}${!callSuccessful ? ` (${failureReason})` : ''}`);

  // Extract answers from data collection (if agent uses structured data collection)
  // NOTE: ElevenLabs does NOT populate data_collection when using server tools.
  // The actual answers are saved by the server tool callbacks (handleZeroScoreCallback,
  // handleLostDealCallback, handleInactivityCallback) DURING the call.
  // This post-call webhook should only fill in completion metadata (duration, transcript,
  // status) and must NOT overwrite answers already saved by server tool callbacks.
  const dataCollection = analysis.data_collection || {};

  // Try to extract answers from data collection fields (usually null with server tools)
  const quantifiedPainPoints = dataCollection.quantified_pain_points ||
    dataCollection.pain_points ||
    null;
  const championInfo = dataCollection.champion ||
    dataCollection.champion_info ||
    null;
  const economicBuyerInfo = dataCollection.economic_buyer ||
    dataCollection.economic_buyer_info ||
    null;

  // Lost deal fields from data collection (usually null with server tools)
  const lossReason = dataCollection.loss_reason || null;
  const competitorName = dataCollection.competitor_name || null;
  const lessonsLearned = dataCollection.lessons_learned || null;

  // Inactivity fields from data collection (usually null with server tools)
  const inactivityStatus = dataCollection.current_status || null;
  const inactivityBlockers = dataCollection.blockers || null;
  const inactivityNextSteps = dataCollection.next_steps || null;

  if (!quantifiedPainPoints && !championInfo && !economicBuyerInfo &&
    !lossReason && !competitorName && !lessonsLearned &&
    !inactivityStatus && !inactivityBlockers && !inactivityNextSteps) {
    console.log('   ℹ️  No structured data from data_collection — answers were saved by server tool callbacks during the call');
  }

  // Update the record in database
  try {
    // Get dynamic variables for fallback lookup and data enrichment
    const dynamicVars = data.conversation_initiation_client_data?.dynamic_variables || {};
    const dealId = dynamicVars.deal_id;

    // Try to find existing record by conversation_id first
    let existingRecord = await prisma.barrierXInfoGathering.findUnique({
      where: { conversationId },
    });

    // Fallback: lookup by deal_id if conversation_id doesn't match
    if (!existingRecord && dealId) {
      console.log(`   ℹ️ No record found by conversation_id, trying deal_id: ${dealId}`);
      existingRecord = await prisma.barrierXInfoGathering.findFirst({
        where: { dealId },
        orderBy: { createdAt: 'desc' },
      });

      if (existingRecord) {
        console.log(`   ✅ Found record by deal_id: ${existingRecord.id}`);
        // Update the conversation_id on the existing record
        await prisma.barrierXInfoGathering.update({
          where: { id: existingRecord.id },
          data: { conversationId },
        });
      }
    }

    if (existingRecord) {
      await prisma.barrierXInfoGathering.update({
        where: { id: existingRecord.id },
        data: {
          status: callSuccessful ? 'COMPLETED' : 'FAILED',
          conversationId, // Ensure conversation_id is set

          // ═══════════════════════════════════════════════════════════════
          // IMPORTANT: Preserve answers already saved by server tool callbacks.
          // Only overwrite if data_collection provided new values (rare).
          // ═══════════════════════════════════════════════════════════════

          // Zero-score fields — preserve server-tool-saved values
          quantifiedPainPoints: quantifiedPainPoints || existingRecord.quantifiedPainPoints || null,
          championInfo: championInfo || existingRecord.championInfo || null,
          economicBuyerInfo: economicBuyerInfo || existingRecord.economicBuyerInfo || null,

          // Lost deal fields — preserve server-tool-saved values
          lossReason: lossReason || existingRecord.lossReason || null,
          competitorName: competitorName || existingRecord.competitorName || null,
          lessonsLearned: lessonsLearned || existingRecord.lessonsLearned || null,

          // Inactivity fields — preserve server-tool-saved values
          inactivityStatus: inactivityStatus || existingRecord.inactivityStatus || null,
          inactivityBlockers: inactivityBlockers || existingRecord.inactivityBlockers || null,
          inactivityNextSteps: inactivityNextSteps || existingRecord.inactivityNextSteps || null,

          // Completion metadata (always set from post-call webhook)
          callDuration,
          transcriptSummary,
          rawTranscript: transcript,
          completedAt: new Date(),

          // Fill in owner/deal info if they were placeholders
          ...(existingRecord.dealName === 'Unknown (from server tool callback)' && dynamicVars.deal_name && {
            dealName: dynamicVars.deal_name,
          }),
          ...(existingRecord.ownerName === 'Unknown' && dynamicVars.owner_name && {
            ownerName: dynamicVars.owner_name,
          }),
          ...((!existingRecord.ownerEmail || existingRecord.ownerEmail === '') && dynamicVars.owner_email && {
            ownerEmail: dynamicVars.owner_email,
          }),
          ...((!existingRecord.ownerPhone || existingRecord.ownerPhone === '') && {
            ownerPhone: metadata.phone_call?.external_number || dynamicVars.owner_phone || '',
          }),
          ...(existingRecord.tenantSlug === 'unknown' && dynamicVars.tenant_slug && {
            tenantSlug: dynamicVars.tenant_slug,
          }),
          ...(!existingRecord.tenantName && dynamicVars.tenant_name && {
            tenantName: dynamicVars.tenant_name,
          }),
          ...(!existingRecord.companyName && dynamicVars.company_name && {
            companyName: dynamicVars.company_name,
          }),
          ...(!existingRecord.hubspotOwnerId && dynamicVars.hubspot_owner_id && {
            hubspotOwnerId: dynamicVars.hubspot_owner_id,
          }),
        },
      });
      console.log(`   ✅ Updated BarrierXInfoGathering record: ${existingRecord.id}`);
    } else {
      console.log(`   ⚠️  No existing record found for conversation: ${conversationId}`);

      // Try to create a new record from webhook data
      const dynamicVars = data.conversation_initiation_client_data?.dynamic_variables || {};

      if (dynamicVars.deal_id) {
        // Determine gathering type from dynamic variables
        const gatheringType = dynamicVars.gathering_type || 'ZERO_SCORE';

        await prisma.barrierXInfoGathering.create({
          data: {
            conversationId,
            gatheringType: gatheringType as any,
            dealId: dynamicVars.deal_id,
            dealName: dynamicVars.deal_name || 'Unknown',
            tenantSlug: dynamicVars.tenant_slug || 'unknown',
            tenantName: dynamicVars.tenant_name || null,
            companyName: dynamicVars.company_name || null,
            ownerName: dynamicVars.owner_name || 'Unknown',
            ownerEmail: dynamicVars.owner_email || '',
            ownerPhone: metadata.phone_call?.external_number || '',
            hubspotOwnerId: dynamicVars.hubspot_owner_id || null,
            status: callSuccessful ? 'COMPLETED' : 'FAILED',

            // Zero-score fields
            quantifiedPainPoints: quantifiedPainPoints || null,
            championInfo: championInfo || null,
            economicBuyerInfo: economicBuyerInfo || null,

            // Lost deal fields
            lossReason: lossReason || null,
            competitorName: competitorName || null,
            lessonsLearned: lessonsLearned || null,

            // Inactivity fields
            inactivityStatus: inactivityStatus || null,
            inactivityBlockers: inactivityBlockers || null,
            inactivityNextSteps: inactivityNextSteps || null,

            // Completion metadata
            callDuration,
            transcriptSummary,
            rawTranscript: transcript,
            completedAt: new Date(),
          },
        });
        console.log(`   ✅ Created new BarrierXInfoGathering record from webhook data`);
      }
    }
  } catch (error: any) {
    console.error(`   ❌ Failed to update database:`, error.message);

    // Log error
    await loggingService.logError({
      errorType: 'DATABASE_ERROR',
      severity: 'HIGH',
      source: 'webhookController.handleBarrierXInfoGatheringWebhook',
      message: error.message || 'Failed to save BarrierX info gathering data',
      stack: error.stack,
      requestData: { conversationId },
    });
  }

  // Log the webhook
  await loggingService.logWebhook({
    webhookType: 'ELEVENLABS_CALL',
    eventType: 'barrierx_info_gathering_completed',
    conversationId,
    agentId: data.agent_id,
    status: 'SUCCESS',
    payload: webhookData,
  });
}

/**
 * Handle BarrierX Info Gathering Server Tool Callback
 * Called DURING the call by ElevenLabs agent when it gathers info from deal owner
 * 
 * Expected payload from server tool:
 * - quantified_pain_points: string
 * - champion: string
 * - economic_buyer: string
 * - deal_id: string
 * - conversation_id: string
 */
export const handleZeroScoreCallback = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n🎯 ════════════════════════════════════════════════════');
    console.log('🎯 ZERO SCORE INFO - Server Tool Callback');
    console.log('🎯 ════════════════════════════════════════════════════');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📦 Raw Body:', JSON.stringify(req.body, null, 2));

    const {
      quantified_pain_points,
      champion,
      economic_buyer,
      deal_id,
      conversation_id,
    } = req.body;

    console.log('\n📋 Extracted Data:');
    console.log(`   Deal ID: ${deal_id || 'not provided'}`);
    console.log(`   Conversation ID: ${conversation_id || 'not provided'}`);
    console.log(`   Pain Points: ${quantified_pain_points ? quantified_pain_points.substring(0, 100) + '...' : 'not provided'}`);
    console.log(`   Champion: ${champion || 'not provided'}`);
    console.log(`   Economic Buyer: ${economic_buyer || 'not provided'}`);

    // Try to find existing record by conversation_id or deal_id
    let existingRecord = null;

    if (conversation_id) {
      existingRecord = await prisma.barrierXInfoGathering.findUnique({
        where: { conversationId: conversation_id },
      });
    }

    if (!existingRecord && deal_id) {
      existingRecord = await prisma.barrierXInfoGathering.findFirst({
        where: { dealId: deal_id },
        orderBy: { createdAt: 'desc' },
      });
    }

    if (existingRecord) {
      // Update existing record
      await prisma.barrierXInfoGathering.update({
        where: { id: existingRecord.id },
        data: {
          quantifiedPainPoints: quantified_pain_points || existingRecord.quantifiedPainPoints,
          championInfo: champion || existingRecord.championInfo,
          economicBuyerInfo: economic_buyer || existingRecord.economicBuyerInfo,
          status: 'IN_PROGRESS',
          conversationId: conversation_id || existingRecord.conversationId,
        },
      });
      console.log(`   ✅ Updated existing record: ${existingRecord.id}`);
    } else {
      // Create new record if none exists (fallback)
      console.log(`   ⚠️ No existing record found - creating new one`);
      const newRecord = await prisma.barrierXInfoGathering.create({
        data: {
          dealId: deal_id || 'unknown',
          dealName: 'Unknown (from server tool callback)',
          tenantSlug: 'unknown',
          ownerName: 'Unknown',
          ownerEmail: '',
          ownerPhone: '',
          conversationId: conversation_id || null,
          quantifiedPainPoints: quantified_pain_points || null,
          championInfo: champion || null,
          economicBuyerInfo: economic_buyer || null,
          status: 'IN_PROGRESS',
        },
      });
      console.log(`   ✅ Created new record: ${newRecord.id}`);
    }

    // Log to AgentX logging system
    await loggingService.logWebhook({
      webhookType: 'ELEVENLABS_TOOL',
      eventType: 'barrierx_info_callback',
      conversationId: conversation_id,
      agentId: config.elevenlabs.infoGatheringAgentId,
      status: 'SUCCESS',
      payload: req.body,
    });

    console.log('   ✅ Logged to AgentX logging system');

    // Return success to ElevenLabs
    res.json({
      success: true,
      message: 'Information saved successfully. Thank the user for providing this information.',
      data: {
        deal_id,
        conversation_id,
        saved_at: new Date().toISOString(),
        pain_points_received: !!quantified_pain_points,
        champion_received: !!champion,
        economic_buyer_received: !!economic_buyer,
      },
    });

  } catch (error: any) {
    console.error('❌ Error in BarrierX info callback:', error);

    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleZeroScoreCallback',
      message: error.message || 'Failed to save BarrierX info',
      stack: error.stack,
      endpoint: req.path,
      requestData: req.body,
    });

    res.status(500).json({
      success: false,
      error: 'Failed to save information',
      message: 'There was an issue saving the information. Please try again.',
    });
  }
};

/**
 * Handle Lost Deal Questionnaire - Server Tool Callback
 * 
 * This is called during a Lost Deal call when the ElevenLabs agent
 * has gathered feedback about why the deal was lost.
 * 
 * Expected body:
 * - loss_reason: string (Q1: What was the primary reason this deal was lost?)
 * - competitor_name: string (Q2: Who was the deal lost to?)
 * - lessons_learned: string (Q3: What could we improve for next time?)
 * - deal_id: string
 * - conversation_id: string
 */
export const handleLostDealCallback = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n💔 ════════════════════════════════════════════════════');
    console.log('💔 LOST DEAL QUESTIONNAIRE - Server Tool Callback');
    console.log('💔 ════════════════════════════════════════════════════');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📦 Raw Body:', JSON.stringify(req.body, null, 2));

    const {
      loss_reason,
      competitor_name,
      lessons_learned,
      deal_id,
      conversation_id,
    } = req.body;

    console.log('\n📋 Extracted Data:');
    console.log(`   Deal ID: ${deal_id || 'not provided'}`);
    console.log(`   Conversation ID: ${conversation_id || 'not provided'}`);
    console.log(`   Loss Reason: ${loss_reason ? loss_reason.substring(0, 100) + '...' : 'not provided'}`);
    console.log(`   Competitor: ${competitor_name || 'not provided'}`);
    console.log(`   Lessons Learned: ${lessons_learned ? lessons_learned.substring(0, 100) + '...' : 'not provided'}`);

    // Try to find existing record by conversation_id or deal_id
    let existingRecord = null;

    if (conversation_id) {
      existingRecord = await prisma.barrierXInfoGathering.findUnique({
        where: { conversationId: conversation_id },
      });
    }

    if (!existingRecord && deal_id) {
      existingRecord = await prisma.barrierXInfoGathering.findFirst({
        where: {
          dealId: deal_id,
          gatheringType: 'LOST_DEAL',
        },
        orderBy: { createdAt: 'desc' },
      });
    }

    if (existingRecord) {
      // Update existing record
      await prisma.barrierXInfoGathering.update({
        where: { id: existingRecord.id },
        data: {
          lossReason: loss_reason || existingRecord.lossReason,
          competitorName: competitor_name || existingRecord.competitorName,
          lessonsLearned: lessons_learned || existingRecord.lessonsLearned,
          status: 'IN_PROGRESS',
          conversationId: conversation_id || existingRecord.conversationId,
        },
      });
      console.log(`   ✅ Updated existing record: ${existingRecord.id}`);
    } else {
      // Create new record if none exists (fallback)
      console.log(`   ⚠️ No existing record found - creating new one`);
      const newRecord = await prisma.barrierXInfoGathering.create({
        data: {
          gatheringType: 'LOST_DEAL',
          dealId: deal_id || 'unknown',
          dealName: 'Unknown (from server tool callback)',
          tenantSlug: 'unknown',
          ownerName: 'Unknown',
          ownerEmail: '',
          ownerPhone: '',
          conversationId: conversation_id || null,
          lossReason: loss_reason || null,
          competitorName: competitor_name || null,
          lessonsLearned: lessons_learned || null,
          status: 'IN_PROGRESS',
        },
      });
      console.log(`   ✅ Created new record: ${newRecord.id}`);
    }

    // Log to AgentX logging system
    await loggingService.logWebhook({
      webhookType: 'ELEVENLABS_TOOL',
      eventType: 'lost_deal_callback',
      conversationId: conversation_id,
      agentId: config.elevenlabs.infoGatheringAgentId,
      status: 'SUCCESS',
      payload: req.body,
    });

    console.log('   ✅ Logged to AgentX logging system');

    // Return success to ElevenLabs
    res.json({
      success: true,
      message: 'Feedback saved successfully. Thank the user for sharing this valuable feedback.',
      data: {
        deal_id,
        conversation_id,
        saved_at: new Date().toISOString(),
        loss_reason_received: !!loss_reason,
        competitor_received: !!competitor_name,
        lessons_received: !!lessons_learned,
      },
    });

  } catch (error: any) {
    console.error('❌ Error in Lost Deal callback:', error);

    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleLostDealCallback',
      message: error.message || 'Failed to save lost deal feedback',
      stack: error.stack,
      endpoint: req.path,
      requestData: req.body,
    });

    res.status(500).json({
      success: false,
      error: 'Failed to save feedback',
      message: 'There was an issue saving the feedback. Please try again.',
    });
  }
};

/**
 * Handle Inactivity Check - Server Tool Callback
 * 
 * This is called during an Inactivity call when the ElevenLabs agent
 * has gathered information about a stale deal.
 * 
 * Expected body:
 * - current_status: string (Q1: What's the current status of this deal?)
 * - blockers: string (Q2: Are there any blockers or challenges?)
 * - next_steps: string (Q3: What are the next steps you're planning?)
 * - deal_id: string
 * - conversation_id: string
 */
export const handleInactivityCallback = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n⏰ ════════════════════════════════════════════════════');
    console.log('⏰ INACTIVITY CHECK - Server Tool Callback');
    console.log('⏰ ════════════════════════════════════════════════════');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📦 Raw Body:', JSON.stringify(req.body, null, 2));

    const {
      current_status,
      blockers,
      next_steps,
      deal_id,
      conversation_id,
    } = req.body;

    console.log('\n📋 Extracted Data:');
    console.log(`   Deal ID: ${deal_id || 'not provided'}`);
    console.log(`   Conversation ID: ${conversation_id || 'not provided'}`);
    console.log(`   Current Status: ${current_status ? current_status.substring(0, 100) + '...' : 'not provided'}`);
    console.log(`   Blockers: ${blockers ? blockers.substring(0, 100) + '...' : 'not provided'}`);
    console.log(`   Next Steps: ${next_steps ? next_steps.substring(0, 100) + '...' : 'not provided'}`);

    // Try to find existing record by conversation_id or deal_id
    let existingRecord = null;

    if (conversation_id) {
      existingRecord = await prisma.barrierXInfoGathering.findUnique({
        where: { conversationId: conversation_id },
      });
    }

    if (!existingRecord && deal_id) {
      existingRecord = await prisma.barrierXInfoGathering.findFirst({
        where: {
          dealId: deal_id,
          gatheringType: 'INACTIVITY',
        },
        orderBy: { createdAt: 'desc' },
      });
    }

    if (existingRecord) {
      // Update existing record
      await prisma.barrierXInfoGathering.update({
        where: { id: existingRecord.id },
        data: {
          inactivityStatus: current_status || existingRecord.inactivityStatus,
          inactivityBlockers: blockers || existingRecord.inactivityBlockers,
          inactivityNextSteps: next_steps || existingRecord.inactivityNextSteps,
          status: 'IN_PROGRESS',
          conversationId: conversation_id || existingRecord.conversationId,
        },
      });
      console.log(`   ✅ Updated existing record: ${existingRecord.id}`);
    } else {
      // Create new record if none exists (fallback)
      console.log(`   ⚠️ No existing record found - creating new one`);
      const newRecord = await prisma.barrierXInfoGathering.create({
        data: {
          gatheringType: 'INACTIVITY',
          dealId: deal_id || 'unknown',
          dealName: 'Unknown (from server tool callback)',
          tenantSlug: 'unknown',
          ownerName: 'Unknown',
          ownerEmail: '',
          ownerPhone: '',
          conversationId: conversation_id || null,
          inactivityStatus: current_status || null,
          inactivityBlockers: blockers || null,
          inactivityNextSteps: next_steps || null,
          status: 'IN_PROGRESS',
        },
      });
      console.log(`   ✅ Created new record: ${newRecord.id}`);
    }

    // Log to AgentX logging system
    await loggingService.logWebhook({
      webhookType: 'ELEVENLABS_TOOL',
      eventType: 'inactivity_callback',
      conversationId: conversation_id,
      agentId: config.elevenlabs.infoGatheringAgentId,
      status: 'SUCCESS',
      payload: req.body,
    });

    console.log('   ✅ Logged to AgentX logging system');

    // Return success to ElevenLabs
    res.json({
      success: true,
      message: 'Update saved successfully. Thank the user for the status update.',
      data: {
        deal_id,
        conversation_id,
        saved_at: new Date().toISOString(),
        status_received: !!current_status,
        blockers_received: !!blockers,
        next_steps_received: !!next_steps,
      },
    });

  } catch (error: any) {
    console.error('❌ Error in Inactivity callback:', error);

    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleInactivityCallback',
      message: error.message || 'Failed to save inactivity check',
      stack: error.stack,
      endpoint: req.path,
      requestData: req.body,
    });

    res.status(500).json({
      success: false,
      error: 'Failed to save update',
      message: 'There was an issue saving the update. Please try again.',
    });
  }
};

/**
 * REX Agent Server Tool — Save Call Results
 * Called by the ElevenLabs agent during the call to store classification,
 * summary, and gathering results. Data is later combined with the
 * conversation.ended webhook to send the full callback to Rex.
 */
export const handleRexCallResults = async (req: Request, res: Response): Promise<void> => {
  try {
    console.log('\n🦖 ════════════════════════════════════════════════════');
    console.log('🦖 REX CALL RESULTS - Server Tool Callback');
    console.log('🦖 ════════════════════════════════════════════════════');
    console.log('⏰ Time:', new Date().toISOString());
    console.log('📦 Raw Body:', JSON.stringify(req.body, null, 2));

    const {
      classification,
      confidence,
      summary,
      gathering_results,
      conversation_id,
    } = req.body;

    console.log('\n📋 Extracted Data:');
    console.log(`   Conversation ID: ${conversation_id || 'not provided'}`);
    console.log(`   Classification: ${classification || 'not provided'}`);
    console.log(`   Confidence: ${confidence ?? 'not provided'}`);
    console.log(`   Summary: ${summary ? summary.substring(0, 100) + '...' : 'not provided'}`);
    console.log(`   Gathering Results: ${gathering_results || 'not provided'}`);

    if (!conversation_id) {
      console.log('   ⚠️ No conversation_id provided');
      res.status(400).json({
        success: false,
        error: 'conversation_id is required',
      });
      return;
    }

    // Parse gathering_results if it's a JSON string
    let parsedGatheringResults = null;
    if (gathering_results) {
      try {
        parsedGatheringResults = typeof gathering_results === 'string'
          ? JSON.parse(gathering_results)
          : gathering_results;
      } catch {
        console.log('   ⚠️ Could not parse gathering_results, storing as-is');
        parsedGatheringResults = gathering_results;
      }
    }

    // Parse confidence as a float
    const parsedConfidence = confidence !== undefined && confidence !== null
      ? parseFloat(String(confidence))
      : null;

    // Find and update the CallLog
    const callLog = await prisma.callLog.findFirst({
      where: { conversationId: conversation_id },
    });

    if (callLog) {
      await prisma.callLog.update({
        where: { id: callLog.id },
        data: {
          rexClassification: classification || null,
          rexConfidence: parsedConfidence,
          rexSummary: summary || null,
          rexGatheringResults: parsedGatheringResults,
        },
      });
      console.log(`   ✅ Updated CallLog: ${callLog.id}`);
    } else {
      console.log(`   ⚠️ No CallLog found for conversation: ${conversation_id}`);
    }

    await loggingService.logWebhook({
      webhookType: 'ELEVENLABS_TOOL',
      eventType: 'rex_call_results',
      conversationId: conversation_id,
      agentId: config.elevenlabs.rexAgentId,
      status: 'SUCCESS',
      payload: req.body,
    });

    res.json({
      success: true,
      message: 'Call results saved successfully. Thank the caller for their time and end the call.',
      data: {
        conversation_id,
        classification_received: !!classification,
        summary_received: !!summary,
        gathering_results_received: !!parsedGatheringResults,
        saved_at: new Date().toISOString(),
      },
    });

  } catch (error: any) {
    console.error('❌ Error in REX call results callback:', error);

    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.handleRexCallResults',
      message: error.message || 'Failed to save REX call results',
      stack: error.stack,
      endpoint: req.path,
      requestData: req.body,
    });

    res.status(500).json({
      success: false,
      error: 'Failed to save call results',
      message: 'There was an issue saving the results. Please try again.',
    });
  }
};

/**
 * Send REX Call Completion Callback
 * POSTs call results to Rex's callbackUrl when a REX call completes
 */
const REX_CALLBACK_RETRY_DELAYS = [5000, 30000, 120000]; // 5s, 30s, 120s

/**
 * POST with exponential backoff retry (3 attempts).
 * Throws after all retries are exhausted.
 */
async function postWithRetry(url: string, payload: any, conversationId: string) {
  let lastError: any;

  for (let attempt = 0; attempt <= REX_CALLBACK_RETRY_DELAYS.length; attempt++) {
    try {
      const response = await axios.post(url, payload, {
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'AgentX-Webhook/1.0',
        },
        timeout: 10000,
      });
      return response;
    } catch (error: any) {
      lastError = error;
      const isLastAttempt = attempt >= REX_CALLBACK_RETRY_DELAYS.length;

      if (isLastAttempt) break;

      const delay = REX_CALLBACK_RETRY_DELAYS[attempt];
      console.log(`   ⚠️ Callback attempt ${attempt + 1} failed (${error.message}). Retrying in ${delay / 1000}s...`);

      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}

async function sendRexCallbackNotification(conversationId: string, webhookData: any): Promise<void> {
  try {
    // Fetch the call log to get the callbackUrl and other REX-specific data
    const callLog = await prisma.callLog.findFirst({
      where: { conversationId },
      select: {
        id: true,
        callbackUrl: true,
        callPurpose: true,
        gatheringGoals: true,
        escalationId: true,
        status: true,
        duration: true,
        callSuccessful: true,
        transcriptSummary: true,
        failureReason: true,
        initiatedAt: true,
        completedAt: true,
        phoneNumber: true,
        ownerName: true,
        dealId: true,
        barrierxUserId: true,
        tenantSlug: true,
        callSid: true,
        rexClassification: true,
        rexConfidence: true,
        rexSummary: true,
        rexGatheringResults: true,
      },
    });

    if (!callLog || !callLog.callbackUrl) {
      console.log('   ⚠️  No callbackUrl found for REX call, skipping callback');
      return;
    }

    const data = webhookData.data || {};
    const metadata = data.metadata || {};

    const outcome = determineCallOutcome(callLog.status, metadata);

    // Use server tool data (populated by agent during the call), fall back to defaults
    const classification = callLog.rexClassification || null;
    const confidence = callLog.rexConfidence ?? 0;
    const summary = callLog.rexSummary || callLog.transcriptSummary || '';
    const gatheringResults = (callLog.rexGatheringResults as any[]) || [];

    // Build callback payload matching Rex's expected format
    const callbackPayload = {
      conversationId: conversationId,
      callSid: callLog.callSid || metadata.phone_call?.call_sid || null,
      escalationId: callLog.escalationId || null,
      dealId: callLog.dealId,
      barrierxUserId: callLog.barrierxUserId,
      tenantId: callLog.tenantSlug,

      outcome: outcome,
      classification: outcome === 'ANSWERED' ? classification : null,
      confidence: outcome === 'ANSWERED' ? confidence : 0,

      summary: summary,

      gatheringResults: gatheringResults,

      callMeta: {
        duration: callLog.duration || 0,
        startedAt: callLog.initiatedAt.toISOString(),
        endedAt: callLog.completedAt?.toISOString() || new Date().toISOString(),
      },
    };

    console.log(`   📤 Posting callback to: ${callLog.callbackUrl}`);

    // POST to Rex's callback URL with retry logic (3x exponential backoff: 5s, 30s, 120s)
    const response = await postWithRetry(callLog.callbackUrl, callbackPayload, conversationId);

    console.log(`   ✅ Callback sent successfully (${response.status})`);

    // Log successful callback
    await loggingService.logActivity({
      activityType: 'WEBHOOK_RECEIVED',
      status: 'SUCCESS',
      conversationId,
      metadata: {
        webhookSent: true,
        callbackUrl: callLog.callbackUrl,
        responseStatus: response.status,
        escalationId: callLog.escalationId,
        outcome: outcome,
      },
    });

  } catch (error: any) {
    console.error('   ❌ Failed to send REX callback after all retries:', error.message);

    // Log callback failure
    await loggingService.logError({
      errorType: 'EXTERNAL_SERVICE',
      severity: 'HIGH',
      source: 'webhookController.sendRexCallbackNotification',
      message: error.message || 'Failed to send REX callback after 3 retries',
      stack: error.stack,
      requestData: {
        conversationId,
        callbackUrl: error.config?.url,
      },
    });
  }
}

/**
 * Determine call outcome from status and metadata
 * Maps to: ANSWERED | VOICEMAIL | NO_ANSWER | BUSY | FAILED
 */
function determineCallOutcome(status: string, metadata: any): string {
  const terminationReason = (metadata.termination_reason || '').toLowerCase();
  const voicemailDetected = metadata?.voicemail_detection?.used === true ||
    terminationReason.includes('voicemail');

  if (voicemailDetected) {
    return 'VOICEMAIL';
  }

  switch (status) {
    case 'COMPLETED':
      return 'ANSWERED';
    case 'NO_ANSWER':
      return 'NO_ANSWER';
    case 'BUSY':
      return 'BUSY';
    case 'FAILED':
    case 'CANCELLED':
      return 'FAILED';
    default:
      if (terminationReason.includes('no_answer') || terminationReason.includes('no answer')) {
        return 'NO_ANSWER';
      }
      if (terminationReason.includes('busy')) {
        return 'BUSY';
      }
      return 'FAILED';
  }
}

/**
 * Extract answers to gathering goals from transcript and analysis
 * NOTE: This is a placeholder - will be replaced by server tool data
 */
function extractGatheringGoalsAnswers(
  gatheringGoals: any,
  transcript: any[],
  analysis: any
): Record<string, string> | null {
  if (!gatheringGoals || (Array.isArray(gatheringGoals) && gatheringGoals.length === 0)) {
    return null;
  }

  const goals = Array.isArray(gatheringGoals) ? gatheringGoals : [];

  // Try to extract from data_collection if available
  const dataCollection = analysis.data_collection || {};

  const answers: Record<string, string> = {};

  // Simple extraction: map gathering goals to data collection fields or transcript
  goals.forEach((goal: string, index: number) => {
    const key = `goal_${index + 1}`;

    // Check if there's a matching field in data_collection
    const answer = dataCollection[`gathering_goal_${index + 1}`] ||
      dataCollection[goal.toLowerCase().replace(/\s+/g, '_')] ||
      'Not explicitly answered in call';

    answers[key] = answer;
  });

  return answers;
}
