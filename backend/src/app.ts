import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { authenticate } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { configRouter } from './modules/config/config.routes.js';
import { employersRouter } from './modules/employers/employers.routes.js';
import { negativeListRouter } from './modules/negativeList/negativeList.routes.js';
import { changeRequestsRouter } from './modules/changeRequests/changeRequests.routes.js';
import { applicationsRouter } from './modules/applications/applications.routes.js';
import { creditLimitsRouter } from './modules/creditLimits/creditLimits.routes.js';
import { coreBankingRouter } from './modules/corebanking/corebanking.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { reviewsRouter } from './modules/reviews/reviews.routes.js';
import { eligibilityRouter } from './modules/eligibility/eligibility.routes.js';
import { workflowsRouter } from './modules/workflows/workflow.routes.js';
import { preAssessmentsRouter } from './modules/preAssessments/preAssessments.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: env.corsOrigin }));
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use('/api/auth', authRouter);

  const api = express.Router();
  api.use(authenticate);
  api.use('/users', usersRouter);
  api.use('/config', configRouter);
  api.use('/employers', employersRouter);
  api.use('/negative-list', negativeListRouter);
  api.use('/change-requests', changeRequestsRouter);
  api.use('/pre-assessments', preAssessmentsRouter);
  api.use('/applications', applicationsRouter);
  api.use('/credit-limits', creditLimitsRouter);
  api.use('/limit-reviews', reviewsRouter);
  api.use('/core-banking', coreBankingRouter);
  api.use('/reports', reportsRouter);
  api.use('/audit', auditRouter);
  api.use('/eligibility', eligibilityRouter);
  api.use('/workflows', workflowsRouter);
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
