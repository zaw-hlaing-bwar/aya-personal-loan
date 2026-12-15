import { env } from './config/env.js';
import { connectDb } from './config/db.js';
import { createApp } from './app.js';
import { runExpiryJob } from './modules/creditLimits/creditLimits.service.js';

async function main() {
  await connectDb();
  const app = createApp();
  app.listen(env.port, () => console.log(`LOS API listening on http://localhost:${env.port}`));

  const tick = () =>
    runExpiryJob()
      .then((r) => (r.offersExpired || r.limitsExpired) && console.log('Expiry job', r))
      .catch((e) => console.error('Expiry job failed', e));
  void tick();
  setInterval(tick, 60 * 60 * 1000).unref();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
