import axios from 'axios';
import { config } from '../config/env';

export interface RexCallPayload {
  phoneNumber: string;
  callerName: string;
  context: string;
  tenantId: string;
  timezone: string;
  utcOffset: number;
  callPurpose: string;
  gatheringGoals?: string[];
  escalationId?: string;
  maxDurationSeconds?: number;
}

export const triggerRexCall = async (payload: RexCallPayload) => {
  const { 
    phoneNumber, 
    callerName, 
    context, 
    tenantId, 
    timezone, 
    utcOffset,
    callPurpose,
    gatheringGoals,
    escalationId,
    maxDurationSeconds
  } = payload;

  const apiKey = config.elevenlabs.apiKey;
  const agentId = config.elevenlabs.rexAgentId;
  const phoneNumberId = config.elevenlabs.phoneNumberId;

  if (!apiKey) {
    throw new Error('ELEVENLABS_KEY not configured');
  }
  if (!agentId) {
    throw new Error('ELEVENLABS_REX_AGENT_ID not configured');
  }
  if (!phoneNumberId) {
    throw new Error('ELEVENLABS_PHONE_NUMBER_ID not configured');
  }

  const dynamicVariables: Record<string, string> = {
    caller_name: callerName,
    context_text: context,
    tenant_id: tenantId,
    timezone: timezone,
    utc_offset: String(utcOffset),
    call_type: 'REX',
    call_purpose: callPurpose,
    current_datetime_utc: new Date().toISOString(),
  };

  // Add optional fields if provided
  if (gatheringGoals && gatheringGoals.length > 0) {
    dynamicVariables.gathering_goals = JSON.stringify(gatheringGoals);
  }
  if (escalationId) {
    dynamicVariables.escalation_id = escalationId;
  }
  if (maxDurationSeconds) {
    dynamicVariables.max_duration_seconds = String(maxDurationSeconds);
  }

  const response = await axios.post(
    'https://api.elevenlabs.io/v1/convai/twilio/outbound-call',
    {
      agent_id: agentId,
      agent_phone_number_id: phoneNumberId,
      to_number: phoneNumber,
      conversation_initiation_client_data: {
        dynamic_variables: dynamicVariables,
      },
    },
    {
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
      },
    }
  );

  return {
    conversationId: response.data.conversation_id,
    callSid: response.data.callSid,
    dynamicVariables,
  };
};
