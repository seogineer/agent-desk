import type { FastifyInstance } from 'fastify';
import type { AppContext } from './context.js';
import {
  CreateJobBodySchema,
  IdParamsSchema,
  PayBodySchema,
  QuoteRequestBodySchema,
} from './schemas.js';
import { toJobView, toPaymentView } from './views.js';

export function registerRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/health', async () => {
    ctx.db.get('SELECT 1 AS ok');
    return {
      ok: true,
      mode: ctx.config.mode,
      modeLabel: ctx.config.mode === 'qa' ? 'QA 실거래' : '로컬 시뮬레이션',
      db: { driver: ctx.db.driver, fallbackReason: ctx.db.fallbackReason },
      signer: ctx.signer ? { address: ctx.signer.address, source: ctx.signer.source } : null,
      hsp: {
        mcpUrl: ctx.config.hspMcpUrl,
        credentialsConfigured: Boolean(ctx.config.appKey && ctx.config.appSecret),
        /** HSP 결제 어댑터가 구현되기 전까지 항상 false */
        livePaymentSupported: false,
      },
    };
  });

  app.post('/api/jobs', async (request, reply) => {
    const body = CreateJobBodySchema.parse(request.body ?? {});
    const job = ctx.ledger.createJob(body);
    reply.code(201);
    return { job: toJobView(ctx, job) };
  });

  app.get('/api/jobs', async () => ({
    jobs: ctx.ledger.listJobs().map((job) => toJobView(ctx, job)),
  }));

  app.get('/api/jobs/:id', async (request) => {
    const { id } = IdParamsSchema.parse(request.params);
    return { job: toJobView(ctx, ctx.ledger.requireJob(id)) };
  });

  app.post('/api/jobs/:id/quotes', async (request, reply) => {
    const { id } = IdParamsSchema.parse(request.params);
    const { tier } = QuoteRequestBodySchema.parse(request.body ?? {});
    const quote = ctx.serviceAgent.issueQuote(id, tier);
    reply.code(201);
    return { quote };
  });

  // 예산 거절도 정상 처리 결과이므로 200 과 status=REJECTED 로 응답한다.
  app.post('/api/jobs/:id/payments', async (request) => {
    const { id } = IdParamsSchema.parse(request.params);
    const { quoteId } = PayBodySchema.parse(request.body ?? {});
    const payment = await ctx.paymentAgent.pay(id, quoteId);
    return {
      payment: toPaymentView(ctx, payment),
      job: toJobView(ctx, ctx.ledger.requireJob(id)),
    };
  });

  app.post('/api/payments/:id/refresh', async (request) => {
    const { id } = IdParamsSchema.parse(request.params);
    const payment = await ctx.paymentAgent.refresh(id);
    return { payment: toPaymentView(ctx, payment) };
  });
}
