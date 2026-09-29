import axios from 'axios';
import { config } from '../config/env';

export interface DemoCallPayload {
  phoneNumber: string;
  clientName: string;
  message?: string;
  adminName: string;
  tenantSlug: string;
  callLogId?: string;
}

export const triggerDemoCall = async (payload: DemoCallPayload) => {
  const { phoneNumber, clientName, message, adminName, tenantSlug, callLogId } = payload;

  const apiKey = config.elevenlabs.apiKey;
  const agentId = config.elevenlabs.demoAgentId;
  const phoneNumberId = config.elevenlabs.phoneNumberId;

  if (!apiKey) {
    throw new Error('ELEVENLABS_KEY not configured');
  }
  if (!agentId) {
    throw new Error('ELEVENLABS_DEMO_AGENT_ID not configured');
  }
  if (!phoneNumberId) {
    throw new Error('ELEVENLABS_PHONE_NUMBER_ID not configured');
  }

  const dynamicVariables: Record<string, string> = {
    client_name: clientName,
    admin_name: adminName,
    tenant_id: tenantSlug,
    tenant_slug: tenantSlug,
    call_type: 'AGENTX_DEMO',
    is_demo_call: 'true',
    current_datetime_utc: new Date().toISOString(),
  };

  if (callLogId) {
    dynamicVariables.call_log_id = callLogId;
    dynamicVariables.callLogId = callLogId;
  }

  if (message && message.trim()) {
    dynamicVariables.message = message.trim();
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
