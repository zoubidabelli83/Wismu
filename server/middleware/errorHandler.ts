import type { NextFunction, Request, Response } from 'express';
import { AppError, notFound } from '../utils/errors.ts';
import { logger } from '../utils/logger.ts';

export function apiNotFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(notFound(`API route not found: ${req.method} ${req.path}`));
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  // Handle malformed JSON request bodies from express.json()
  if (
    err instanceof SyntaxError &&
    typeof (err as SyntaxError & { status?: number }).status === 'number' &&
    (err as SyntaxError & { status?: number }).status === 400
  ) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Request body must be valid JSON.',
        requestId: req.requestId,
      },
    });
    return;
  }

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error('api_server_error', {
        requestId: req.requestId,
        code: err.code,
        message: err.message,
        cause: err.cause instanceof Error ? err.cause.message : undefined,
      });
    } else {
      logger.warn('api_client_error', {
        requestId: req.requestId,
        statusCode: err.statusCode,
        code: err.code,
        path: req.path,
      });
    }

    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
        requestId: req.requestId,
      },
    });
    return;
  }

  logger.error('unhandled_api_error', {
    requestId: req.requestId,
    path: req.path,
    error: err instanceof Error ? { name: err.name, message: err.message } : String(err),
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred.',
      requestId: req.requestId,
    },
  });
}
