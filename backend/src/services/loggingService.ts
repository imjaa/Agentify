/**
 * Logging Service
 * 
 * Centralized logging for all AgentX backend activities.
 * Provides helper functions to log calls, activities, webhooks, errors, etc.
 */

import prisma from '../config/database';
import {
  ActivityType,
  Status,
  CallType,
  CallStatus,
  CallDirection,
  TriggerSource,
  CrmActionType,
  WebhookType,
  SchedulerJobType,
  ErrorType,
  Severity,
  SmsStatus,
  CallPurpose
} from '@prisma/client';

// ============================================
// ACTIVITY LOGGING
// ============================================

export const logActivity = async (data: {
  activityType: ActivityType;
  status?: Status;
  userId?: string;
  userName?: string;
  userEmail?: string;
  barrierxUserId?: string;
  hubspotOwnerId?: string;
  tenantSlug?: string;
  tenantName?: string;
  dealId?: string;
  dealName?: string;
  meetingId?: string;
  meetingTitle?: string;
  conversationId?: string;
  callSid?: string;
  metadata?: any;
  errorMessage?: string;
  errorStack?: string;
  duration?: number;
}) => {
  try {
    return await prisma.activityLog.create({
      data: {
        ...data,
        status: data.status || 'PENDING',
        metadata: data.metadata ? JSON.parse(JSON.stringify(data.metadata)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to log activity:', error);
    return null;
  }
};

export const updateActivityLog = async (id: string, data: {
  status?: Status;
  errorMessage?: string;
  errorStack?: string;
  duration?: number;
  completedAt?: Date;
}) => {
  try {
    return await prisma.activityLog.update({
      where: { id },
      data,
    });
  } catch (error) {
    console.error('❌ Failed to update activity log:', error);
    return null;
  }
};

// ============================================
// CALL LOGGING
// ============================================

export const logCallInitiation = async (data: {
  callType: CallType;
  callDirection?: CallDirection;
  userId: string;
  userName: string;
  userEmail: string;
  barrierxUserId?: string;
  hubspotOwnerId?: string;
  tenantSlug?: string;
  tenantName?: string;
  dealId: string | null;
  dealName: string;
  // Optional: NL workflow calls are not tied to a HubSpot meeting. Pre/post-
  // meeting callers continue to pass these as strings.
  meetingId?: string | null;
  meetingTitle?: string | null;
  phoneNumber: string;
  ownerName?: string;
  agentId?: string;
  triggerSource: TriggerSource;
  triggerUserId?: string;
  dynamicVariables?: any;
  conversationId?: string;
  callSid?: string;
  retryAttempt?: number;
  parentCallId?: string;
  // REX-specific fields
  callPurpose?: CallPurpose;
  context?: string;
  gatheringGoals?: string[];
  escalationId?: string;
  callbackUrl?: string;
  maxDurationSeconds?: number;
}) => {
  try {
    return await prisma.callLog.create({
      data: {
        ...data,
        status: 'INITIATED',
        retryAttempt: data.retryAttempt || 1,
        maxRetries: 3,
        dynamicVariables: data.dynamicVariables ? JSON.parse(JSON.stringify(data.dynamicVariables)) : undefined,
        gatheringGoals: data.gatheringGoals ? JSON.parse(JSON.stringify(data.gatheringGoals)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to log call initiation:', error);
    return null;
  }
};

export const updateCallLog = async (
  conversationId: string,
  data: {
    status?: CallStatus;
    callDirection?: CallDirection;
    answeredAt?: Date;
    completedAt?: Date;
    duration?: number;
    callSuccessful?: boolean;
    failureReason?: string;
    transcriptSummary?: string;
    webhookData?: any;
  }
) => {
  try {
    return await prisma.callLog.updateMany({
      where: { conversationId },
      data: {
        ...data,
        webhookData: data.webhookData ? JSON.parse(JSON.stringify(data.webhookData)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to update call log:', error);
    return null;
  }
};

export const updateCallLogByCallSid = async (
  callSid: string,
  data: {
    conversationId?: string;
    status?: CallStatus;
    callDirection?: CallDirection;
    answeredAt?: Date;
    completedAt?: Date;
    duration?: number;
    callSuccessful?: boolean;
    failureReason?: string;
    transcriptSummary?: string;
    webhookData?: any;
  }
) => {
  try {
    return await prisma.callLog.updateMany({
      where: { callSid },
      data: {
        ...data,
        webhookData: data.webhookData ? JSON.parse(JSON.stringify(data.webhookData)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to update call log by callSid:', error);
    return null;
  }
};

export const updateCallLogById = async (
  id: string,
  data: {
    conversationId?: string;
    callSid?: string;
    status?: CallStatus;
    callDirection?: CallDirection;
    answeredAt?: Date;
    completedAt?: Date;
    duration?: number;
    callSuccessful?: boolean;
    failureReason?: string;
    transcriptSummary?: string;
    dynamicVariables?: any;
    webhookData?: any;
  }
) => {
  try {
    return await prisma.callLog.update({
      where: { id },
      data: {
        ...data,
        dynamicVariables: data.dynamicVariables ? JSON.parse(JSON.stringify(data.dynamicVariables)) : undefined,
        webhookData: data.webhookData ? JSON.parse(JSON.stringify(data.webhookData)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to update call log by ID:', error);
    return null;
  }
};

// ============================================
// CRM ACTION LOGGING
// ============================================

export const logCrmAction = async (data: {
  actionType: CrmActionType;
  userId?: string;
  userName?: string;
  userEmail?: string;
  barrierxUserId?: string;
  hubspotOwnerId?: string;
  conversationId?: string;
  dealId?: string;
  tenantSlug: string;
  tenantName?: string;
  ownerId: string;
  entityId?: string;
  title?: string;
  body?: string;
  status?: Status;
  errorMessage?: string;
  metadata?: any;
}) => {
  try {
    return await prisma.crmActionLog.create({
      data: {
        ...data,
        status: data.status || 'PENDING',
        metadata: data.metadata ? JSON.parse(JSON.stringify(data.metadata)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to log CRM action:', error);
    return null;
  }
};

export const updateCrmActionLog = async (id: string, data: {
  status?: Status;
  entityId?: string;
  errorMessage?: string;
  completedAt?: Date;
}) => {
  try {
    return await prisma.crmActionLog.update({
      where: { id },
      data,
    });
  } catch (error) {
    console.error('❌ Failed to update CRM action log:', error);
    return null;
  }
};

// ============================================
// WEBHOOK LOGGING
// ============================================

export const logWebhook = async (data: {
  webhookType: WebhookType;
  eventType: string;
  conversationId?: string;
  agentId?: string;
  tenantSlug?: string;
  tenantName?: string;
  barrierxUserId?: string;
  hubspotOwnerId?: string;
  status?: Status;
  processingTime?: number;
  errorMessage?: string;
  payload: any;
  response?: any;
  signature?: string;
  signatureValid?: boolean;
}) => {
  try {
    return await prisma.webhookLog.create({
      data: {
        ...data,
        status: data.status || 'SUCCESS',
        payload: JSON.parse(JSON.stringify(data.payload)),
        response: data.response ? JSON.parse(JSON.stringify(data.response)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to log webhook:', error);
    return null;
  }
};

// ============================================
// SCHEDULER LOGGING
// ============================================

export const logSchedulerStart = async (jobType: SchedulerJobType, tenantContext?: {
  tenantSlug?: string;
  tenantName?: string;
  barrierxUserId?: string;
  hubspotOwnerId?: string;
}) => {
  try {
    return await prisma.schedulerLog.create({
      data: {
        jobType,
        status: 'RUNNING',
        ...tenantContext,
      },
    });
  } catch (error) {
    console.error('❌ Failed to log scheduler start:', error);
    return null;
  }
};

export const logSchedulerComplete = async (
  id: string,
  data: {
    status: Status;
    totalUsers?: number;
    preCallsTriggered?: number;
    postCallsTriggered?: number;
    errorsCount?: number;
    errorMessage?: string;
    metadata?: any;
  }
) => {
  try {
    const startLog = await prisma.schedulerLog.findUnique({ where: { id } });
    const duration = startLog ? Date.now() - startLog.startedAt.getTime() : undefined;

    return await prisma.schedulerLog.update({
      where: { id },
      data: {
        ...data,
        completedAt: new Date(),
        duration,
        metadata: data.metadata ? JSON.parse(JSON.stringify(data.metadata)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to log scheduler completion:', error);
    return null;
  }
};

export const deleteSchedulerLog = async (id: string) => {
  try {
    await prisma.schedulerLog.delete({
      where: { id },
    });
    return true;
  } catch (error) {
    console.error('❌ Failed to delete scheduler log:', error);
    return false;
  }
};

// ============================================
// ERROR LOGGING
// ============================================

export const logError = async (data: {
  errorType: ErrorType;
  severity: Severity;
  source: string;
  message: string;
  stack?: string;
  code?: string;
  userId?: string;
  userName?: string;
  userEmail?: string;
  barrierxUserId?: string;
  hubspotOwnerId?: string;
  tenantSlug?: string;
  tenantName?: string;
  dealId?: string;
  endpoint?: string;
  method?: string;
  requestData?: any;
  responseData?: any;
}) => {
  try {
    return await prisma.errorLog.create({
      data: {
        ...data,
        requestData: data.requestData ? JSON.parse(JSON.stringify(data.requestData)) : undefined,
        responseData: data.responseData ? JSON.parse(JSON.stringify(data.responseData)) : undefined,
      },
    });
  } catch (error) {
    console.error('❌ Failed to log error:', error);
    return null;
  }
};

// ============================================
// SMS LOGGING
// ============================================

export const logSmsNotification = async (data: {
  messageSid?: string;
  status: SmsStatus;
  toPhone: string;
  fromPhone: string;
  messageBody?: string;
  userId: string;
  barrierxUserId?: string;
  hubspotOwnerId?: string;
  tenantSlug?: string;
  tenantName?: string;
  userName?: string;
  userEmail?: string;
  ownerName?: string;
  dealId?: string;
  dealName?: string;
  meetingId?: string;
  meetingTitle?: string;
  errorMessage?: string;
  twilioErrorCode?: string;
  triggerSource?: TriggerSource;
}) => {
  try {
    return await prisma.smsLog.create({
      data: {
        ...data,
        triggerSource: data.triggerSource || 'SCHEDULED',
      },
    });
  } catch (error) {
    console.error('❌ Failed to log SMS notification:', error);
    return null;
  }
};

export const updateSmsLog = async (
  id: string,
  data: {
    status?: SmsStatus;
    messageSid?: string;
    errorMessage?: string;
    twilioErrorCode?: string;
  }
) => {
  try {
    return await prisma.smsLog.update({
      where: { id },
      data,
    });
  } catch (error) {
    console.error('❌ Failed to update SMS log:', error);
    return null;
  }
};

export const getSmsLogs = async (filters: {
  userId?: string;
  userEmail?: string;
  tenantSlug?: string;
  status?: SmsStatus | SmsStatus[];
  triggerSource?: TriggerSource | TriggerSource[];
  meetingId?: string;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}) => {
  try {
    const where: any = {};

    if (filters.userId) where.userId = filters.userId;
    if (filters.userEmail) where.userEmail = filters.userEmail;
    if (filters.tenantSlug) where.tenantSlug = filters.tenantSlug;
    if (filters.status) {
      where.status = Array.isArray(filters.status)
        ? { in: filters.status }
        : filters.status;
    }
    if (filters.triggerSource) {
      where.triggerSource = Array.isArray(filters.triggerSource)
        ? { in: filters.triggerSource }
        : filters.triggerSource;
    }
    if (filters.meetingId) where.meetingId = filters.meetingId;
    if (filters.startDate || filters.endDate) {
      where.createdAt = {};
      if (filters.startDate) where.createdAt.gte = filters.startDate;
      if (filters.endDate) where.createdAt.lte = filters.endDate;
    }

    const [logs, total] = await Promise.all([
      prisma.smsLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit || 50,
        skip: filters.offset || 0,
      }),
      prisma.smsLog.count({ where }),
    ]);

    return { logs, total };
  } catch (error) {
    console.error('❌ Failed to get SMS logs:', error);
    return { logs: [], total: 0 };
  }
};

// ============================================
// QUERY HELPERS
// ============================================

export const getCallLogs = async (filters: {
  userId?: string;
  userEmail?: string;
  tenantSlug?: string;
  dealId?: string;
  callType?: CallType | CallType[];
  status?: CallStatus | CallStatus[];
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}) => {
  try {
    const where: any = {};

    if (filters.userId) where.userId = filters.userId;
    if (filters.userEmail) where.userEmail = filters.userEmail;
    if (filters.tenantSlug) where.tenantSlug = filters.tenantSlug;
    if (filters.dealId) where.dealId = filters.dealId;
    if (filters.callType) {
      where.callType = Array.isArray(filters.callType)
        ? { in: filters.callType }
        : filters.callType;
    }
    if (filters.status) {
      where.status = Array.isArray(filters.status)
        ? { in: filters.status }
        : filters.status;
    }
    if (filters.startDate || filters.endDate) {
      where.initiatedAt = {};
      if (filters.startDate) where.initiatedAt.gte = filters.startDate;
      if (filters.endDate) where.initiatedAt.lte = filters.endDate;
    }

    const [logs, total] = await Promise.all([
      prisma.callLog.findMany({
        where,
        orderBy: { initiatedAt: 'desc' },
        take: filters.limit || 50,
        skip: filters.offset || 0,
      }),
      prisma.callLog.count({ where }),
    ]);

    return { logs, total };
  } catch (error) {
    console.error('❌ Failed to get call logs:', error);
    return { logs: [], total: 0 };
  }
};

export const getActivityLogs = async (filters: {
  userId?: string;
  userEmail?: string;
  tenantSlug?: string;
  activityType?: ActivityType;
  status?: Status;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}) => {
  try {
    const where: any = {};

    if (filters.userId) where.userId = filters.userId;
    if (filters.userEmail) where.userEmail = filters.userEmail;
    if (filters.tenantSlug) where.tenantSlug = filters.tenantSlug;
    if (filters.activityType) where.activityType = filters.activityType;
    if (filters.status) where.status = filters.status;
    if (filters.startDate || filters.endDate) {
      where.createdAt = {};
      if (filters.startDate) where.createdAt.gte = filters.startDate;
      if (filters.endDate) where.createdAt.lte = filters.endDate;
    }

    const [logs, total] = await Promise.all([
      prisma.activityLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit || 50,
        skip: filters.offset || 0,
      }),
      prisma.activityLog.count({ where }),
    ]);

    return { logs, total };
  } catch (error) {
    console.error('❌ Failed to get activity logs:', error);
    return { logs: [], total: 0 };
  }
};

export const getErrorLogs = async (filters: {
  userId?: string;
  userEmail?: string;
  tenantSlug?: string;
  errorType?: ErrorType;
  severity?: Severity;
  isResolved?: boolean;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}) => {
  try {
    const where: any = {};

    if (filters.userId) where.userId = filters.userId;
    if (filters.userEmail) where.userEmail = filters.userEmail;
    if (filters.tenantSlug) where.tenantSlug = filters.tenantSlug;
    if (filters.errorType) where.errorType = filters.errorType;
    if (filters.severity) where.severity = filters.severity;
    if (filters.isResolved !== undefined) where.isResolved = filters.isResolved;
    if (filters.startDate || filters.endDate) {
      where.createdAt = {};
      if (filters.startDate) where.createdAt.gte = filters.startDate;
      if (filters.endDate) where.createdAt.lte = filters.endDate;
    }

    const [logs, total] = await Promise.all([
      prisma.errorLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit || 50,
        skip: filters.offset || 0,
      }),
      prisma.errorLog.count({ where }),
    ]);

    return { logs, total };
  } catch (error) {
    console.error('❌ Failed to get error logs:', error);
    return { logs: [], total: 0 };
  }
};

export const getWebhookLogs = async (filters: {
  webhookType?: WebhookType;
  eventType?: string;
  conversationId?: string;
  tenantSlug?: string;
  status?: Status;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}) => {
  try {
    const where: any = {};

    if (filters.webhookType) where.webhookType = filters.webhookType;
    if (filters.eventType) where.eventType = filters.eventType;
    if (filters.conversationId) where.conversationId = filters.conversationId;
    if (filters.tenantSlug) where.tenantSlug = filters.tenantSlug;
    if (filters.status) where.status = filters.status;
    if (filters.startDate || filters.endDate) {
      where.createdAt = {};
      if (filters.startDate) where.createdAt.gte = filters.startDate;
      if (filters.endDate) where.createdAt.lte = filters.endDate;
    }

    const [logs, total] = await Promise.all([
      prisma.webhookLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit || 50,
        skip: filters.offset || 0,
      }),
      prisma.webhookLog.count({ where }),
    ]);

    return { logs, total };
  } catch (error) {
    console.error('❌ Failed to get webhook logs:', error);
    return { logs: [], total: 0 };
  }
};

export const getSchedulerLogs = async (filters: {
  jobType?: SchedulerJobType;
  tenantSlug?: string;
  status?: Status;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}) => {
  try {
    const where: any = {};

    if (filters.jobType) where.jobType = filters.jobType;
    if (filters.tenantSlug) where.tenantSlug = filters.tenantSlug;
    if (filters.status) where.status = filters.status;
    if (filters.startDate || filters.endDate) {
      where.startedAt = {};
      if (filters.startDate) where.startedAt.gte = filters.startDate;
      if (filters.endDate) where.startedAt.lte = filters.endDate;
    }

    const [logs, total] = await Promise.all([
      prisma.schedulerLog.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        take: filters.limit || 50,
        skip: filters.offset || 0,
      }),
      prisma.schedulerLog.count({ where }),
    ]);

    return { logs, total };
  } catch (error) {
    console.error('❌ Failed to get scheduler logs:', error);
    return { logs: [], total: 0 };
  }
};

export const getCrmActionLogs = async (filters: {
  actionType?: CrmActionType | CrmActionType[];
  conversationId?: string;
  tenantSlug?: string;
  dealId?: string;
  status?: Status | Status[];
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}) => {
  try {
    const where: any = {};

    if (filters.actionType) {
      where.actionType = Array.isArray(filters.actionType)
        ? { in: filters.actionType }
        : filters.actionType;
    }
    if (filters.conversationId) where.conversationId = filters.conversationId;
    if (filters.tenantSlug) where.tenantSlug = filters.tenantSlug;
    if (filters.dealId) where.dealId = filters.dealId;
    if (filters.status) {
      where.status = Array.isArray(filters.status)
        ? { in: filters.status }
        : filters.status;
    }
    if (filters.startDate || filters.endDate) {
      where.createdAt = {};
      if (filters.startDate) where.createdAt.gte = filters.startDate;
      if (filters.endDate) where.createdAt.lte = filters.endDate;
    }

    const [logs, total] = await Promise.all([
      prisma.crmActionLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit || 50,
        skip: filters.offset || 0,
      }),
      prisma.crmActionLog.count({ where }),
    ]);

    return { logs, total };
  } catch (error) {
    console.error('❌ Failed to get CRM action logs:', error);
    return { logs: [], total: 0 };
  }
};

// ============================================
// ANALYTICS HELPERS
// ============================================

export const getCallAnalytics = async (userId?: string, days: number = 7, tenantSlug?: string) => {
  try {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const where: any = {
      initiatedAt: { gte: startDate },
    };
    if (userId) where.userId = userId;
    if (tenantSlug) where.tenantSlug = tenantSlug;

    // ⚡ OPTIMIZED: Use database aggregation instead of fetching all records
    const [
      total,
      statusCounts,
      typeCounts,
      triggerCounts,
      durationAggregate
    ] = await Promise.all([
      // Total count
      prisma.callLog.count({ where }),

      // Group by status
      prisma.callLog.groupBy({
        by: ['status'],
        where,
        _count: { id: true },
      }),

      // Group by type
      prisma.callLog.groupBy({
        by: ['callType'],
        where,
        _count: { id: true },
      }),

      // Group by trigger source
      prisma.callLog.groupBy({
        by: ['triggerSource'],
        where,
        _count: { id: true },
      }),

      // Aggregate duration
      prisma.callLog.aggregate({
        where,
        _sum: { duration: true },
        _avg: { duration: true },
      }),
    ]);

    // Process aggregated results efficiently
    const statusMap = new Map(statusCounts.map(s => [s.status, s._count.id]));
    const typeMap = new Map(typeCounts.map(t => [t.callType, t._count.id]));
    const triggerMap = new Map(triggerCounts.map(t => [t.triggerSource, t._count.id]));

    const successful = statusMap.get('COMPLETED') || 0;
    const failed = (statusMap.get('FAILED') || 0) +
      (statusMap.get('NO_ANSWER') || 0) +
      (statusMap.get('BUSY') || 0);
    const pending = (statusMap.get('INITIATED') || 0) +
      (statusMap.get('RINGING') || 0) +
      (statusMap.get('ANSWERED') || 0);

    return {
      total,
      successful,
      failed,
      successRate: total > 0 ? (successful / total) * 100 : 0,
      avgDuration: durationAggregate._avg.duration || 0,
      byType: {
        preCalls: typeMap.get('PRE_CALL') || 0,
        postCalls: typeMap.get('POST_CALL') || 0,
      },
      byTrigger: {
        manual: triggerMap.get('MANUAL') || 0,
        scheduled: triggerMap.get('SCHEDULED') || 0,
        retry: triggerMap.get('RETRY') || 0,
      },
      byStatus: {
        completed: successful,
        failed,
        pending,
      },
    };
  } catch (error) {
    console.error('❌ Failed to get call analytics:', error);
    return null;
  }
};

export const getDashboardStats = async (tenantSlug?: string) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const callWhere: any = { initiatedAt: { gte: today } };
    const errorWhere: any = { severity: 'CRITICAL' as const, isResolved: false };
    const activityWhere: any = {};

    if (tenantSlug) {
      callWhere.tenantSlug = tenantSlug;
      errorWhere.tenantSlug = tenantSlug;
      activityWhere.tenantSlug = tenantSlug;
    }

    const [
      totalCallsToday,
      callAnalytics,
      criticalErrors,
      recentActivity,
    ] = await Promise.all([
      prisma.callLog.count({ where: callWhere }),
      getCallAnalytics(undefined, 1, tenantSlug),
      prisma.errorLog.count({ where: errorWhere }),
      prisma.activityLog.findMany({
        where: activityWhere,
        take: 10,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      totalCallsToday,
      successRate: callAnalytics?.successRate || 0,
      criticalErrors,
      recentActivity,
    };
  } catch (error) {
    console.error('❌ Failed to get dashboard stats:', error);
    return null;
  }
};

// ============================================
// TIMESERIES HELPERS
// ============================================

interface CallLogForTimeseries {
  initiatedAt: Date;
  status: string;
  callType: string;
  duration: number | null;
}

interface TimeseriesEntry {
  date: string;
  total: number;
  successful: number;
  failed: number;
  preCalls: number;
  postCalls: number;
  totalDuration: number;
  avgDuration: number;
}

/**
 * Group call logs by time period (day or month)
 * Extracted for testability and reuse
 */
export const groupCallsByTimePeriod = (
  calls: CallLogForTimeseries[],
  groupBy: 'day' | 'month' = 'day'
): TimeseriesEntry[] => {
  const timeSeriesMap = new Map<string, Omit<TimeseriesEntry, 'avgDuration'>>();

  calls.forEach(call => {
    const date = new Date(call.initiatedAt);
    let key: string;

    if (groupBy === 'month') {
      key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    } else {
      // Default to day
      key = date.toISOString().split('T')[0];
    }

    if (!timeSeriesMap.has(key)) {
      timeSeriesMap.set(key, {
        date: key,
        total: 0,
        successful: 0,
        failed: 0,
        preCalls: 0,
        postCalls: 0,
        totalDuration: 0,
      });
    }

    const entry = timeSeriesMap.get(key)!;
    entry.total += 1;

    if (call.status === 'COMPLETED') entry.successful += 1;
    if (['FAILED', 'NO_ANSWER', 'BUSY'].includes(call.status)) entry.failed += 1;
    if (call.callType === 'PRE_CALL') entry.preCalls += 1;
    if (call.callType === 'POST_CALL') entry.postCalls += 1;
    if (call.duration) entry.totalDuration += call.duration;
  });

  // Convert to array and add avgDuration
  return Array.from(timeSeriesMap.values()).map(entry => ({
    ...entry,
    avgDuration: entry.total > 0 ? Math.round(entry.totalDuration / entry.total) : 0,
  }));
};

