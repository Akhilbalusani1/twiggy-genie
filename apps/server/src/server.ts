import { app } from './app';
import { simulatorTick } from './commerce/orders';
import { env } from './config/env';
import { closeDb, db } from './db/mongo';
import { logger } from './utils/logger';

await db();
const server = app.listen(env.PORT, () => logger.info({ port: env.PORT, public: env.publicBaseUrl }, 'twiggy genie is listening'));
const ticker = setInterval(() => { simulatorTick().catch((err) => logger.warn({ err }, 'simulator tick failed')); }, 15_000);

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, () => {
    clearInterval(ticker);
    server.close(() => { void closeDb().then(() => process.exit(0)); });
    setTimeout(() => process.exit(0), 8000).unref();
  });
}
