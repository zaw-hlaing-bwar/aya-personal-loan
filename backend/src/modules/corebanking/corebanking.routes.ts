import { Router } from 'express';
import { nrcSchema, parse } from '../../common/validate.js';
import { notFound } from '../../common/errors.js';
import { coreBanking } from './index.js';
import { coreBanking as mockCoreBanking } from './mockCoreBanking.js';
import { deriveFeatures } from '../assessment/features.js';

export const coreBankingRouter = Router();

/** Dummy customers available in the mock core banking system (for demos and testing). None when real data is in use. */
coreBankingRouter.get('/scenarios', (_req, res) => {
  res.json(coreBanking === mockCoreBanking ? mockCoreBanking.listScenarios() : []);
});

/** Looks up a customer by NRC to prefill the application form. */
coreBankingRouter.get('/customers', async (req, res) => {
  const nrc = parse(nrcSchema, req.query.nrc);
  const c = await coreBanking.findCustomerByNrc(nrc);
  if (!c) throw notFound('Customer in core banking');
  res.json({
    customerId: c.customerId,
    fullName: c.fullName,
    nrc: c.nrc,
    dateOfBirth: c.dateOfBirth,
    phone: c.phone,
    customerSince: c.customerSince,
    payroll: c.payroll ?? null,
    accounts: c.accounts.map((a) => ({ accountNo: a.accountNo, type: a.type, currentBalance: a.currentBalance, openedAt: a.openedAt })),
    facilities: c.facilities,
    features: deriveFeatures(c, new Date()),
  });
});
