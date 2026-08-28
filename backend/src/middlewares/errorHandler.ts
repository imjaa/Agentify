import { Request, Response, NextFunction } from 'express';

interface AnalyticsError {
  name: string;
  message: string;
  statusCode: number;
}

export const errorHandler = (
  err: Error & { statusCode?: number; status?: number },
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  console.error('Error:', err);

  const statusCode = err.statusCode || err.status || 500;

  // Attach structured error for the analytics middleware to read
  // via res.locals.analyticsError on the 'finish' event.
  (res.locals as any).analyticsError = {
    name: err.name || 'Error',
    message: err.message || 'Internal server error',
    statusCode,
  } satisfies AnalyticsError;

  res.status(statusCode).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined,
  });
};

