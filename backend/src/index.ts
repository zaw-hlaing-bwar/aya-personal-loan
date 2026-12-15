import { env } from './config/env.js';
import { connectDb } from './config/db.js';
import { createApp } from './app.js';
import { runExpiryJob } from './modules/creditLimits/creditLimits.service.js';
import { runDueReviews } from './modules/reviews/reviews.service.js';
import { takeSnapshot } from './modules/reports/portfolio.service.js';

async function main() {
  await connectDb();
  const app = createApp();
  app.listen(env.port, () => console.log(`LOS API listening on http://localhost:${env.port}`));

  // Hourly housekeeping: expire offers/limits, review limits that are due, then snapshot the portfolio.
  const tick = async () => {
    try {
      const e = await runExpiryJob();
      if (e.offersExpired || e.limitsExpired || e.reviewsSuperseded) console.log('Expiry job', e);
      const r = await runDueReviews();
      if (r.reviewed || r.failed) console.log('Review job', r);
      // Last: the snapshot should reflect today's expiries and freezes.
      await takeSnapshot();
    } catch (err) {
      console.error('Lifecycle job failed', err);
    }
  };
  void tick();
  setInterval(tick, 60 * 60 * 1000).unref();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
