import { Types } from 'mongoose';
import { ageOn } from '../../common/money.js';
import { Application, ApplicationDocument, LIVE_GUARANTEE_STATUSES } from '../../models/Application.js';
import { CreditLimit } from '../../models/CreditLimit.js';
import { Employer } from '../../models/Employer.js';
import type { ActiveConfig } from '../config/config.service.js';
import type { ProductParams, Segment } from '../config/productConfig.schema.js';
import { coreBanking } from '../corebanking/mockCoreBanking.js';
import type { CbsCustomer } from '../corebanking/types.js';
import { screenPerson } from '../screening/screening.service.js';
import { Assessment, AssessmentInput, EmployerSnapshot, GuarantorCheck, determineSegment, runAssessment } from './engine.js';
import { deriveFeatures } from './features.js';

/** The application's employer, or failing that the payroll employer known to core banking. */
async function resolveEmployer(
  app: ApplicationDocument,
  cbs: CbsCustomer | null,
  excludeLimitIds: Types.ObjectId[] = [],
): Promise<EmployerSnapshot | null> {
  const employerId = app.applicant.employment?.employerId;
  const emp = employerId
    ? await Employer.findById(employerId).lean()
    : cbs?.payroll
      ? await Employer.findOne({ code: cbs.payroll.employerCode, active: true }).lean()
      : null;
  if (!emp) return null;

  const [exposure] = await CreditLimit.aggregate<{ total: number }>([
    {
      $match: {
        employerId: emp._id,
        status: { $in: ['ACTIVE', 'FROZEN'] },
        applicationId: { $ne: app._id },
        _id: { $nin: excludeLimitIds },
      },
    },
    { $group: { _id: null, total: { $sum: '$approvedLimit' } } },
  ]);
  return {
    id: String(emp._id),
    code: emp.code,
    name: emp.name,
    tier: emp.tier,
    isPayrollPartner: emp.isPayrollPartner,
    exposureCap: emp.exposureCap ?? null,
    currentExposure: exposure?.total ?? 0,
  };
}

/** Why a guarantor is not eligible (empty = eligible). Pure, so impact previews can re-check stored data. */
export function guarantorReasons(
  g: Pick<GuarantorCheck, 'age' | 'monthlyIncome' | 'negativeListHit' | 'sanctionsHit' | 'activeGuarantees' | 'cbsCurrentDpd' | 'cbsHasWrittenOff'> & { isApplicant: boolean },
  p: ProductParams,
): string[] {
  const reasons: string[] = [];
  if (g.age < p.guarantor.minAge || g.age > p.guarantor.maxAge) {
    reasons.push(`Age ${g.age} outside ${p.guarantor.minAge}–${p.guarantor.maxAge}`);
  }
  if (g.monthlyIncome < p.guarantor.minMonthlyIncome) {
    reasons.push(`Income below ${p.guarantor.minMonthlyIncome.toLocaleString()}`);
  }
  if (g.negativeListHit) reasons.push('On internal negative list');
  if (g.sanctionsHit) reasons.push('Sanctions / watchlist match');
  if (g.activeGuarantees >= p.guarantor.maxActiveGuarantees) {
    reasons.push(`Already guarantees ${g.activeGuarantees} live application(s) (max ${p.guarantor.maxActiveGuarantees})`);
  }
  if ((g.cbsCurrentDpd ?? 0) > 0) reasons.push(`Currently ${g.cbsCurrentDpd} days overdue at the bank`);
  if (g.cbsHasWrittenOff) reasons.push('Has a written-off facility at the bank');
  if (g.isApplicant) reasons.push('Guarantor cannot be the applicant');
  return reasons;
}

export async function checkGuarantor(
  app: ApplicationDocument,
  g: ApplicationDocument['guarantors'][number],
  p: ProductParams,
  now: Date,
  /** Applications whose guarantees should not count (the one a renewal replaces). */
  excludeAppIds: Types.ObjectId[] = [],
): Promise<GuarantorCheck> {
  const [screening, activeGuarantees, gCbs] = await Promise.all([
    screenPerson(g.nrc, g.fullName),
    Application.countDocuments({
      _id: { $nin: [app._id, ...excludeAppIds] },
      status: { $in: LIVE_GUARANTEE_STATUSES },
      'guarantors.nrc': g.nrc,
    }),
    coreBanking.findCustomerByNrc(g.nrc),
  ]);
  const f = deriveFeatures(gCbs, now);
  const age = ageOn(g.dateOfBirth, now);
  const reasons = guarantorReasons(
    {
      age,
      monthlyIncome: g.monthlyIncome,
      negativeListHit: screening.negativeListHit,
      sanctionsHit: screening.sanctionsHit,
      activeGuarantees,
      cbsCurrentDpd: f.currentDpd,
      cbsHasWrittenOff: f.hasWrittenOff,
      isApplicant: g.nrc === app.applicant.nrc,
    },
    p,
  );

  return {
    guarantorId: String(g._id),
    fullName: g.fullName,
    nrc: g.nrc,
    age,
    monthlyIncome: g.monthlyIncome,
    negativeListHit: screening.negativeListHit,
    sanctionsHit: screening.sanctionsHit,
    activeGuarantees,
    cbsCurrentDpd: f.currentDpd,
    cbsHasWrittenOff: f.hasWrittenOff,
    eligible: reasons.length === 0,
    reasons,
  };
}

export interface InputOptions {
  /** Overrides the requested amount (reviews use the product maximum to measure capacity). */
  requestedLimit?: number;
  /** Months elapsed since the application, added to time with employer (reviews). */
  extraEmploymentMonths?: number;
}

/** Gathers everything the engine needs: core banking, employer, screening and guarantor checks. */
export async function buildAssessmentInput(
  app: ApplicationDocument,
  cfg: ActiveConfig,
  now = new Date(),
  opts: InputOptions = {},
): Promise<AssessmentInput> {
  const p = cfg.params;
  const cbsCustomer = await coreBanking.findCustomerByNrc(app.applicant.nrc);
  // A renewal replaces the old limit: neither the old limit (employer cap) nor its
  // application (guarantor's live guarantees) may count against the renewal.
  const exclude = app.renewalOfLimitId ? [app.renewalOfLimitId] : [];
  const oldLimit = app.renewalOfLimitId ? await CreditLimit.findById(app.renewalOfLimitId).select('applicationId').lean() : null;
  const excludeApps = oldLimit?.applicationId ? [oldLimit.applicationId] : [];
  const [employer, screening, guarantors] = await Promise.all([
    resolveEmployer(app, cbsCustomer, exclude),
    screenPerson(app.applicant.nrc, app.applicant.fullName),
    Promise.all(app.guarantors.map((g) => checkGuarantor(app, g, p, now, excludeApps))),
  ]);

  return {
    now,
    configVersion: cfg.version,
    applicant: {
      age: ageOn(app.applicant.dateOfBirth, now),
      employmentMonths: (app.applicant.employment?.employmentMonths ?? 0) + (opts.extraEmploymentMonths ?? 0),
      residenceYears: app.applicant.residenceYears ?? 0,
      dependents: app.applicant.dependents ?? 0,
      declaredMonthlyIncome: app.applicant.declaredMonthlyIncome,
      declaredMonthlyObligations: app.applicant.declaredMonthlyObligations ?? 0,
      documentedMonthlyIncome: app.applicant.documentedMonthlyIncome ?? null,
    },
    requestedLimit: opts.requestedLimit ?? app.requestedLimit,
    employer,
    cbs: deriveFeatures(cbsCustomer, now),
    screening,
    guarantors,
  };
}

export async function assessApplication(app: ApplicationDocument, cfg: ActiveConfig, now = new Date()): Promise<Assessment> {
  return runAssessment(await buildAssessmentInput(app, cfg, now), cfg.params);
}

/** Segment without a full assessment: used for the document checklist while drafting. */
export async function currentSegment(app: ApplicationDocument, p: ProductParams, now = new Date()): Promise<Segment> {
  const cbsCustomer = await coreBanking.findCustomerByNrc(app.applicant.nrc);
  const employer = await resolveEmployer(app, cbsCustomer);
  return determineSegment(deriveFeatures(cbsCustomer, now), employer, p);
}

export interface ChecklistItem {
  type: string;
  label: string;
  owner: 'APPLICANT' | 'GUARANTOR';
  guarantorId?: string;
  guarantorName?: string;
  required: boolean;
  /** At least one uploaded document that is not rejected. */
  uploaded: boolean;
  verified: boolean;
  documentIds: string[];
}

export function buildChecklist(app: ApplicationDocument, segment: Segment, p: ProductParams): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  const match = (type: string, owner: string, guarantorId?: Types.ObjectId) =>
    app.documents.filter(
      (d) => d.type === type && d.owner === owner && (owner === 'APPLICANT' || String(d.guarantorId) === String(guarantorId)),
    );
  const item = (req: ProductParams['documents'][number], guarantor?: ApplicationDocument['guarantors'][number]): ChecklistItem => {
    const docs = match(req.type, req.owner, guarantor?._id);
    return {
      type: req.type,
      label: req.label,
      owner: req.owner,
      guarantorId: guarantor ? String(guarantor._id) : undefined,
      guarantorName: guarantor?.fullName,
      required: req.requiredFor.includes(segment),
      uploaded: docs.some((d) => d.status !== 'REJECTED'),
      verified: docs.some((d) => d.status === 'VERIFIED'),
      documentIds: docs.map((d) => String(d._id)),
    };
  };
  for (const req of p.documents) {
    if (req.owner === 'APPLICANT') items.push(item(req));
    else app.guarantors.forEach((g) => items.push(item(req, g)));
  }
  return items;
}
