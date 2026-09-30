import api from './api';

export interface TriggerDemoCallPayload {
  phoneNumber: string;
  clientName: string;
  message?: string;
  tenantSlug?: string;
}

export interface TriggerDemoCallResponse {
  success: boolean;
  message: string;
  conversationId: string;
  callSid?: string;
  callLogId?: string;
}

export const triggerDemoCall = async (
  payload: TriggerDemoCallPayload
): Promise<TriggerDemoCallResponse> => {
  const response = await api.post<TriggerDemoCallResponse>('/admin/demo-call', payload);
  return response.data;
};
