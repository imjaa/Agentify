import api from './api';

export interface MeetingCallsConfig {
  preMeetingMinutes: number;
  postMeetingMinutes: number;
}

export interface PlatformConfig {
  meetingCalls: MeetingCallsConfig;
}

interface PlatformConfigResponse {
  success: boolean;
  config: PlatformConfig;
}

export const getPlatformConfig = async (): Promise<PlatformConfig> => {
  const response = await api.get<PlatformConfigResponse>('/admin/config');
  return response.data.config;
};

export const updateMeetingCallsConfig = async (
  meetingCalls: MeetingCallsConfig
): Promise<PlatformConfig> => {
  const response = await api.patch<PlatformConfigResponse>('/admin/config', { meetingCalls });
  return response.data.config;
};
