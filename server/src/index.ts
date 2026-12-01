import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createContext } from './context.js';

const config = loadConfig();
const ctx = createContext(config);
const app = await buildApp(ctx, { logger: true });

// 인증이 없으므로 기본값은 루프백 바인딩이다.
await app.listen({ port: config.port, host: config.host });
app.log.info(`mode=${config.mode} db=${ctx.db.driver}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => {
      ctx.db.close();
      process.exit(0);
    });
  });
}
