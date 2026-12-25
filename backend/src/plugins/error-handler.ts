import type { FastifyError, FastifyInstance } from 'fastify';
import { AppError } from '../shared/errors.js';

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
    request_id: string;
  };
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    const body: ErrorEnvelope = {
      error: {
        code: 'NOT_FOUND',
        message: `Route ${request.method} ${request.url} not found.`,
        request_id: request.id,
      },
    };
    return reply.code(404).send(body);
  });

  app.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      const body: ErrorEnvelope = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
          request_id: request.id,
        },
      };
      return reply.code(error.statusCode).send(body);
    }

    if ('validation' in error && error.validation) {
      const body: ErrorEnvelope = {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed.',
          details: error.validation,
          request_id: request.id,
        },
      };
      return reply.code(400).send(body);
    }

    request.log.error({ err: error, request_id: request.id }, 'Unhandled server error');

    const body: ErrorEnvelope = {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
        request_id: request.id,
      },
    };
    return reply.code(500).send(body);
  });
}
