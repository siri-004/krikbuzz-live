import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface HttpishError {
  status?: number;
  statusCode?: number;
  type?: string;
  code?: string;
  message?: string;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) {
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed',
      details: err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
    return;
  }

  const httpErr = err as HttpishError | undefined;

  if (httpErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && httpErr?.status === 400)) {
    res.status(400).json({ error: 'Invalid JSON request body' });
    return;
  }

  if (httpErr?.type === 'entity.too.large' || httpErr?.status === 413) {
    res.status(413).json({ error: 'Request payload is too large' });
    return;
  }

  if (httpErr?.code === '23505') {
    res.status(409).json({ error: 'Resource already exists' });
    return;
  }

  console.error('[server] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
}
