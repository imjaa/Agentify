/**
 * Time helper utilities for meeting filtering
 */

import { getPostCallWindowBounds } from '../services/platformConfigService';

export interface TimeWindow {
  start: number;
  end: number;
}

export const getPreCallWindow = (preMeetingMinutes: number): TimeWindow => {
  const now = Date.now();
  return {
    start: now,
    end: now + preMeetingMinutes * 60 * 1000,
  };
};

export const getPostCallWindow = (postMeetingMinutes: number): TimeWindow => {
  const { windowStart, windowEnd } = getPostCallWindowBounds(postMeetingMinutes);
  return {
    start: windowStart,
    end: windowEnd,
  };
};

export const isInPreCallWindow = (startTime: string, preMeetingMinutes: number): boolean => {
  const meetingStart = new Date(startTime).getTime();
  const window = getPreCallWindow(preMeetingMinutes);
  return meetingStart >= window.start && meetingStart <= window.end;
};

export const isInPostCallWindow = (endTime: string, postMeetingMinutes: number): boolean => {
  const meetingEnd = new Date(endTime).getTime();
  const window = getPostCallWindow(postMeetingMinutes);
  return meetingEnd >= window.start && meetingEnd <= window.end;
};

export const isMeetingOngoing = (startTime: string, endTime: string): boolean => {
  const now = Date.now();
  const start = new Date(startTime).getTime();
  const end = new Date(endTime).getTime();
  return start <= now && end >= now;
};

export const getTimeDescription = (startTime: string): string => {
  const now = Date.now();
  const start = new Date(startTime).getTime();
  const diff = start - now;
  const minutes = Math.abs(Math.floor(diff / 60000));

  if (diff > 0) {
    return `Starts in ${minutes} minute${minutes !== 1 ? 's' : ''}`;
  }
  return `Started ${minutes} minute${minutes !== 1 ? 's' : ''} ago`;
};
