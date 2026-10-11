interface ApiErrorResponse {
  response?: {
    status?: number;
    data?: {
      error?: string;
      message?: string;
      details?: string;
    };
  };
  code?: string;
}

/**
 * Returns a user-friendly error message from an API call error.
 * Handles network drops, unreachable backend (502/503/504), backend payload errors,
 * and falls back to a provided default message.
 */
export function getApiErrorMessage(err: unknown, defaultFallback: string): string {
  if (!err) return defaultFallback;

  const axiosErr = err as ApiErrorResponse;

  if (
    !axiosErr.response ||
    axiosErr.code === 'ERR_NETWORK' ||
    axiosErr.code === 'ECONNABORTED' ||
    [502, 503, 504].includes(axiosErr.response?.status ?? 0)
  ) {
    return 'The server could not be reached. Try again later!';
  }

  const data = axiosErr.response?.data;
  if (data?.details && typeof data.details === 'string') return data.details;
  if (data?.error && typeof data.error === 'string') return data.error;
  if (data?.message && typeof data.message === 'string') return data.message;

  return defaultFallback;
}
