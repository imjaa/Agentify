import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { getRedisClient } from '../config/redis';

const CONFIG_ID = 'default';
const REDIS_KEY = 'agentx:platform-config';
const POST_CALL_TOLERANCE_MINUTES = 3;
const MIN_MINUTES = 1;
const MAX_MINUTES = 180;

export interface MeetingCallsConfig {
  preMeetingMinutes: number;
  postMeetingMinutes: number;
}

export interface PlatformConfigValue {
  meetingCalls: MeetingCallsConfig;
}

export const DEFAULT_PLATFORM_CONFIG: PlatformConfigValue = {
  meetingCalls: {
    preMeetingMinutes: 30,
    postMeetingMinutes: 18,
  },
};

const toJson = (value: PlatformConfigValue): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

let memoryCache: PlatformConfigValue | null = null;

const isValidMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_MINUTES && value <= MAX_MINUTES;

const mergeWithDefaults = (raw: unknown): PlatformConfigValue => {
  const incoming = (raw && typeof raw === 'object' ? raw : {}) as Partial<PlatformConfigValue>;
  const meetingCalls = incoming.meetingCalls ?? DEFAULT_PLATFORM_CONFIG.meetingCalls;

  return {
    meetingCalls: {
      preMeetingMinutes: isValidMinutes(meetingCalls.preMeetingMinutes)
        ? meetingCalls.preMeetingMinutes
        : DEFAULT_PLATFORM_CONFIG.meetingCalls.preMeetingMinutes,
      postMeetingMinutes: isValidMinutes(meetingCalls.postMeetingMinutes)
        ? meetingCalls.postMeetingMinutes
        : DEFAULT_PLATFORM_CONFIG.meetingCalls.postMeetingMinutes,
    },
  };
};

const writeCaches = async (value: PlatformConfigValue): Promise<void> => {
  memoryCache = value;
  try {
    const redis = await getRedisClient();
    if (redis) {
      await redis.set(REDIS_KEY, JSON.stringify(value));
    }
  } catch (error: any) {
    console.error('❌ Failed to write platform config to Redis:', error.message);
  }
};

const readFromRedis = async (): Promise<PlatformConfigValue | null> => {
  try {
    const redis = await getRedisClient();
    if (!redis) return null;
    const cached = await redis.get(REDIS_KEY);
    if (!cached) return null;
    return mergeWithDefaults(JSON.parse(cached));
  } catch (error: any) {
    console.error('❌ Failed to read platform config from Redis:', error.message);
    return null;
  }
};

const loadFromDb = async (): Promise<PlatformConfigValue> => {
  const existing = await prisma.platformConfig.findUnique({ where: { id: CONFIG_ID } });
  if (existing) {
    return mergeWithDefaults(existing.value);
  }

  const created = await prisma.platformConfig.create({
    data: { id: CONFIG_ID, value: toJson(DEFAULT_PLATFORM_CONFIG) },
  });
  return mergeWithDefaults(created.value);
};

export const getPlatformConfig = async (): Promise<PlatformConfigValue> => {
  if (memoryCache) return memoryCache;

  const fromRedis = await readFromRedis();
  if (fromRedis) {
    memoryCache = fromRedis;
    return fromRedis;
  }

  const fromDb = await loadFromDb();
  await writeCaches(fromDb);
  return fromDb;
};

export const updatePlatformConfig = async (
  patch: { meetingCalls?: Partial<MeetingCallsConfig> }
): Promise<PlatformConfigValue> => {
  if (patch.meetingCalls) {
    if (
      patch.meetingCalls.preMeetingMinutes !== undefined &&
      !isValidMinutes(patch.meetingCalls.preMeetingMinutes)
    ) {
      throw new Error(`preMeetingMinutes must be an integer between ${MIN_MINUTES} and ${MAX_MINUTES}`);
    }
    if (
      patch.meetingCalls.postMeetingMinutes !== undefined &&
      !isValidMinutes(patch.meetingCalls.postMeetingMinutes)
    ) {
      throw new Error(`postMeetingMinutes must be an integer between ${MIN_MINUTES} and ${MAX_MINUTES}`);
    }
  }

  const current = await getPlatformConfig();
  const next = mergeWithDefaults({
    meetingCalls: {
      ...current.meetingCalls,
      ...patch.meetingCalls,
    },
  });

  await prisma.platformConfig.upsert({
    where: { id: CONFIG_ID },
    create: { id: CONFIG_ID, value: toJson(next) },
    update: { value: toJson(next) },
  });

  await writeCaches(next);
  return next;
};

export const warmPlatformConfigCache = async (): Promise<void> => {
  await getPlatformConfig();
  console.log(
    `⚙️  Platform config loaded: pre T-${memoryCache?.meetingCalls.preMeetingMinutes}, post T+${memoryCache?.meetingCalls.postMeetingMinutes}`
  );
};

export const getPostCallWindowBounds = (postMeetingMinutes: number, now = Date.now()) => {
  const windowStart = now - (postMeetingMinutes + POST_CALL_TOLERANCE_MINUTES) * 60 * 1000;
  const windowEnd = now - Math.max(postMeetingMinutes - POST_CALL_TOLERANCE_MINUTES, 0) * 60 * 1000;
  return { windowStart, windowEnd };
};
