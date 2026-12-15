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
import { Assessment, EmployerSnapshot, GuarantorCheck, determineSegment, runAssessment } from './engine.js';
import { deriveFeatures } from './features.js';

/** The application's employer, or failing that the payroll employer known to core banking. */
async function resolveEmployer(app: ApplicationDocument, cbs: CbsCustomer | null): Promise<EmployerSnapshot | null> {
  const employerId = app.applicant.employment?.employerId;
  const emp = employerId
    ? await Employer.findById(employerId).lean()
    : cbs?.payroll
      ? await Employer.findOne({ code: cbs.payroll.employerCode, active: true }).lean()
      : null;
  if (!emp) return null;

  const [exposure] = await CreditLimit.aggregate<{ total: number }>([
    { $match: { employerId: emp._id, status: { $in: ['ACTIVE', 'FROZEN'] }, applicationId: { $ne: app._id } } },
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

async function checkGuarantor(
  app: ApplicationDocument,
  g: ApplicationDocument['guarantors'][number],
  p: ProductParams,
  now: Date,
): Promise<GuarantorCheck> {
  const [screening, activeGuarantees, gCbs] = await Promise.all([
    screenPerson(g.nrc, g.fullName),
    Application.countDocuments({
      _id: { $ne: app._id },
      status: { $in: LIVE_GUARANTEE_STATUSES },
      'guarantors.nrc': g.nrc,
    }),
    coreBanking.findCustomerByNrc(g.nrc),
  ]);
  const f = deriveFeatures(gCbs, now);
  const age = ageOn(g.dateOfBirth, now);
  const reasons: string[] = [];
  if (age < p.guarantor.minAge || age > p.guarantor.maxAge) {
    reasons.push(`Age ${age} outside ${p.guarantor.minAge}–${p.guarantor.maxAge}`);
  }
  if (g.monthlyIncome < p.guarantor.minMonthlyIncome) {
    reasons.push(`Income below ${p.guarantor.minMonthlyIncome.toLocaleString()}`);
  }
  if (screening.negativeListHit) reasons.push('On internal negative list');
  if (screening.sanctionsHit) reasons.push('Sanctions / watchlist match');
  if (activeGuarantees >= p.guarantor.maxActiveGuarantees) {
    reasons.push(`Already guarantees ${activeGuarantees} live application(s) (max ${p.guarantor.maxActiveGuarantees})`);
  }
  if ((f.currentDpd ?? 0) > 0) reasons.push(`Currently ${f.currentDpd} days overdue at the bank`);
  if (f.hasWrittenOff) reasons.push('Has a written-off facility at the bank');
  if (g.nrc === app.applicant.nrc) reasons.push('Guarantor cannot be the applicant');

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

export async function assessApplication(app: ApplicationDocument, cfg: ActiveConfig, now = new Date()): Promise<Assessment> {
  const p = cfg.params;
  const cbsCustomer = await coreBanking.findCustomerByNrc(app.applicant.nrc);
  const [employer, screening, guarantors] = await Promise.all([
    resolveEmployer(app, cbsCustomer),
    screenPerson(app.applicant.nrc, app.applicant.fullName),
    Promise.all(app.guarantors.map((g) => checkGuarantor(app, g, p, now))),
  ]);

  return runAssessment(
    {
      now,
      configVersion: cfg.version,
      applicant: {
        age: ageOn(app.applicant.dateOfBirth, now),
        employmentMonths: app.applicant.employment?.employmentMonths ?? 0,
        residenceYears: app.applicant.residenceYears ?? 0,
        dependents: app.applicant.dependents ?? 0,
        declaredMonthlyIncome: app.applicant.declaredMonthlyIncome,
        declaredMonthlyObligations: app.applicant.declaredMonthlyObligations ?? 0,
        documentedMonthlyIncome: app.applicant.documentedMonthlyIncome ?? null,
      },
      requestedLimit: app.requestedLimit,
      employer,
      cbs: deriveFeatures(cbsCustomer, now),
      screening,
      guarantors,
    },
    p,
  );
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
