/**
 * Redact common secret / credential field names before analytics ingest.
 * Values are replaced with "[REDACTED]"; structure is preserved.
 */

const SENSITIVE_KEY =
  /^(authorization|cookie|set-cookie|password|passwd|secret|token|access_token|refresh_token|api[_-]?key|x-api-key|raw_?prompt|prompt_text)$/i;

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactValue);
  }

  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) ? '[REDACTED]' : redactValue(nested);
    }
    return out;
  }

  return value;
}

/**
 * Deep-clone-ish redact of an event (or any JSON-like value).
 * Safe to call on already-clean payloads — non-sensitive fields pass through.
 */
export function redactSensitiveFields<T>(input: T): T {
  return redactValue(input) as T;
}
