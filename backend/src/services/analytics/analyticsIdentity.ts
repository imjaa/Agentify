/**
 * BarrierX Analytics identity contract
 *
 * Every analytics event must use:
 *   - tenant_id  = BarrierX tenant slug (stable workspace id)
 *   - user_id    = BarrierX user UUID only (never the AgentX DB `users.id`)
 *   - user_email = optional, for readable logs
 *
 * If `barrierxUserId` is missing, omit `user_id` rather than falling back
 * to the AgentX local id — mixing namespaces fragments Tenants / Active users.
 */

export interface AnalyticsIdentity {
  tenantId: string;
  /** BarrierX user UUID — undefined when unknown */
  userId?: string;
  userEmail?: string;
}

/** Minimal auth / JWT shape used to resolve analytics identity. */
export type AnalyticsUserLike = {
  email?: string;
  tenantSlug?: string;
  /** BarrierX platform user UUID */
  barrierxUserId?: string;
} | null | undefined;

/**
 * Resolve tenant / user fields for BarrierX Analytics ingest.
 *
 * @param user - Authenticated JWT user (or equivalent)
 * @param overrides - Optional tenant/email overrides (e.g. body.tenantSlug).
 *                    `userId` override must already be a BarrierX UUID.
 */
export function resolveAnalyticsIdentity(
  user: AnalyticsUserLike,
  overrides?: {
    tenantId?: string;
    /** BarrierX user UUID only */
    userId?: string;
    userEmail?: string;
  },
): AnalyticsIdentity {
  const tenantId = overrides?.tenantId || user?.tenantSlug || 'agentx';
  const userId = overrides?.userId || user?.barrierxUserId || undefined;
  const userEmail = overrides?.userEmail || user?.email || undefined;

  return {
    tenantId,
    ...(userId ? { userId } : {}),
    ...(userEmail ? { userEmail } : {}),
  };
}

/**
 * Build LLM / cost `AnalyticsContext`-compatible fields from an auth user.
 */
export function analyticsCtxFromUser(
  user: AnalyticsUserLike,
  extra?: {
    taskName?: string;
    runId?: string;
    /** Override tenant slug (e.g. from request body) */
    tenantId?: string;
    /** BarrierX user UUID override (webhooks, etc.) */
    userId?: string;
  },
): {
  tenantId: string;
  userId?: string;
  taskName?: string;
  runId?: string;
} {
  const identity = resolveAnalyticsIdentity(user, {
    tenantId: extra?.tenantId,
    userId: extra?.userId,
  });

  return {
    tenantId: identity.tenantId,
    ...(identity.userId ? { userId: identity.userId } : {}),
    ...(extra?.taskName ? { taskName: extra.taskName } : {}),
    ...(extra?.runId ? { runId: extra.runId } : {}),
  };
}
