import axios from 'axios';
import { config } from '../config/env';

export interface RexCallPayload {
  phoneNumber: string;
  callerName: string;
  context: string;
  tenantId: string;
  timezone: string;
  utcOffset: number;
}

export const triggerRexCall = async (payload: RexCallPayload) => {
  const { phoneNumber, callerName, context, tenantId, timezone, utcOffset } = payload;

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
    current_datetime_utc: new Date().toISOString(),
  };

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
