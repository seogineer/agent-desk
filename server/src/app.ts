import cors from '@fastify/cors';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import type { AppContext } from './context.js';
import { DomainError } from './errors.js';
import { registerRoutes } from './routes.js';

export async function buildApp(ctx: AppContext, options: { logger?: boolean } = {}) {
  const app = Fastify({ logger: options.logger ?? false });
  await app.register(cors, { origin: [ctx.config.webOrigin] });

  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (error instanceof DomainError) {
      return reply.code(error.statusCode).send({ error: error.code, message: error.message });
    }
    const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({ error: 'BAD_REQUEST' });
    }
    request.log.error(error);
    return reply.code(500).send({ error: 'INTERNAL_ERROR' });
  });

  registerRoutes(app, ctx);
  return app;
}
