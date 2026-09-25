import { Response } from 'express';

import { AuthRequest } from '../middlewares/auth';
import * as platformConfigService from '../services/platformConfigService';

const toInteger = (value: unknown): number | undefined => {
  if (value === undefined) return undefined;
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isInteger(Number(value))) {
    return Number(value);
  }
  return NaN;
};

export const getPlatformConfig = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const config = await platformConfigService.getPlatformConfig();
    res.json({ success: true, config });
  } catch (error) {
    console.error('Get platform config error:', error);
    res.status(500).json({ error: 'Failed to load platform config' });
  }
};

export const updatePlatformConfig = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const meetingCalls = (req.body?.meetingCalls ?? {}) as Record<string, unknown>;

    const patch: { preMeetingMinutes?: number; postMeetingMinutes?: number } = {};

    if ('preMeetingMinutes' in meetingCalls) {
      const pre = toInteger(meetingCalls.preMeetingMinutes);
      if (Number.isNaN(pre)) {
        res.status(400).json({ error: 'meetingCalls.preMeetingMinutes must be an integer' });
        return;
      }
      patch.preMeetingMinutes = pre;
    }

    if ('postMeetingMinutes' in meetingCalls) {
      const post = toInteger(meetingCalls.postMeetingMinutes);
      if (Number.isNaN(post)) {
        res.status(400).json({ error: 'meetingCalls.postMeetingMinutes must be an integer' });
        return;
      }
      patch.postMeetingMinutes = post;
    }

    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: 'Provide meetingCalls.preMeetingMinutes and/or postMeetingMinutes' });
      return;
    }

    const config = await platformConfigService.updatePlatformConfig({ meetingCalls: patch });
    res.json({ success: true, config });
  } catch (error: any) {
    if (typeof error?.message === 'string' && error.message.includes('must be an integer')) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Update platform config error:', error);
    res.status(500).json({ error: 'Failed to update platform config' });
  }
};
