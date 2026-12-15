import type { ProductParams } from './productConfig.schema.js';
import { defaultRenewalParams, defaultReviewParams } from './lifecycleDefaults.js';

/**
 * Starting configuration loaded by the seed script.
 * All numbers are PLACEHOLDERS for the Risk team to replace. They change through the
 * maker-checker config workflow, never by editing this file in production.
 */
export const defaultProductParams: ProductParams = {
  product: { code: 'PL', name: 'Personal Loan (Pre-approved Limit)', currency: 'MMK' },
  segmentation: { payrollMinSalaryMonths: 3, etbMinHistoryMonths: 6 },
  limits: {
    minLimit: 500_000,
    maxLimit: 30_000_000,
    roundingUnit: 100_000,
    segmentCaps: { PAYROLL: 30_000_000, ETB: 20_000_000, NTB: 10_000_000 },
  },
  incomeMultipleByGrade: { A: 10, B: 8, C: 6, D: 4, E: 0 },
  affordability: {
    assumedTenorMonths: 24,
    dbrCapPctByGrade: { A: 50, B: 45, C: 40, D: 35, E: 0 },
    incomeHaircutPctBySegment: { PAYROLL: 0, ETB: 10, NTB: 20 },
    obligationBufferPct: 10,
  },
  pricing: {
    annualRatePctByGrade: { A: 13, B: 14, C: 15, D: 16, E: 16 },
    maxAnnualRatePct: 16,
    processingFeePct: 1,
  },
  offer: { limitValidityMonths: 12, offerExpiryDays: 30 },
  guarantor: {
    minCount: 1,
    maxCount: 2,
    minAge: 21,
    maxAge: 65,
    minMonthlyIncome: 300_000,
    maxActiveGuarantees: 2,
  },
  documents: [
    { type: 'NRC_FRONT', label: 'NRC (front)', owner: 'APPLICANT', requiredFor: ['PAYROLL', 'ETB', 'NTB'] },
    { type: 'NRC_BACK', label: 'NRC (back)', owner: 'APPLICANT', requiredFor: ['PAYROLL', 'ETB', 'NTB'] },
    { type: 'HOUSEHOLD_REG', label: 'Household registration (Form 10)', owner: 'APPLICANT', requiredFor: ['ETB', 'NTB'] },
    { type: 'EMPLOYMENT_LETTER', label: 'Employment letter', owner: 'APPLICANT', requiredFor: ['PAYROLL', 'ETB', 'NTB'] },
    { type: 'PAYSLIP', label: 'Payslips (last 3 months)', owner: 'APPLICANT', requiredFor: ['ETB', 'NTB'] },
    { type: 'BANK_STATEMENT', label: 'Other bank statement (6 months)', owner: 'APPLICANT', requiredFor: ['NTB'] },
    { type: 'WARD_RECOMMENDATION', label: 'Ward administrator recommendation', owner: 'APPLICANT', requiredFor: ['NTB'] },
    { type: 'NRC_FRONT', label: 'Guarantor NRC (front)', owner: 'GUARANTOR', requiredFor: ['PAYROLL', 'ETB', 'NTB'] },
    { type: 'NRC_BACK', label: 'Guarantor NRC (back)', owner: 'GUARANTOR', requiredFor: ['PAYROLL', 'ETB', 'NTB'] },
    { type: 'GUARANTOR_CONSENT', label: 'Signed guarantee form', owner: 'GUARANTOR', requiredFor: ['PAYROLL', 'ETB', 'NTB'] },
    { type: 'INCOME_PROOF', label: 'Guarantor income proof', owner: 'GUARANTOR', requiredFor: ['NTB'] },
  ],
  rules: [
    { code: 'AGE_MIN', description: 'Applicant at least 21', fact: 'applicant.age', operator: 'gte', value: 21, severity: 'KNOCKOUT', enabled: true },
    { code: 'AGE_MAX', description: 'Applicant at most 60', fact: 'applicant.age', operator: 'lte', value: 60, severity: 'KNOCKOUT', enabled: true },
    { code: 'MIN_INCOME', description: 'Assessed monthly income at least 300,000', fact: 'income.assessed', operator: 'gte', value: 300_000, severity: 'KNOCKOUT', enabled: true },
    { code: 'MIN_EMPLOYMENT', description: 'At least 6 months with current employer', fact: 'applicant.employmentMonths', operator: 'gte', value: 6, severity: 'KNOCKOUT', enabled: true },
    { code: 'NEGATIVE_LIST', description: 'Applicant not on internal negative list', fact: 'screening.negativeListHit', operator: 'eq', value: false, severity: 'KNOCKOUT', enabled: true },
    { code: 'SANCTIONS', description: 'No sanctions / watchlist match', fact: 'screening.sanctionsHit', operator: 'eq', value: false, severity: 'KNOCKOUT', enabled: true },
    { code: 'NO_CURRENT_DPD', description: 'No overdue amount on any facility at the bank', fact: 'cbs.currentDpd', operator: 'lte', value: 0, severity: 'KNOCKOUT', segments: ['PAYROLL', 'ETB'], enabled: true },
    { code: 'NO_WRITE_OFF', description: 'No written-off facility at the bank', fact: 'cbs.hasWrittenOff', operator: 'eq', value: false, severity: 'KNOCKOUT', segments: ['PAYROLL', 'ETB'], enabled: true },
    { code: 'GUARANTOR_ELIGIBLE', description: 'At least one eligible guarantor', fact: 'guarantor.eligibleCount', operator: 'gte', value: 1, severity: 'KNOCKOUT', enabled: true },
    { code: 'PAST_DPD_30', description: 'Worst arrears in last 12 months at most 30 days', fact: 'cbs.maxDpd12m', operator: 'lte', value: 30, severity: 'REFER', segments: ['PAYROLL', 'ETB'], enabled: true },
    { code: 'SALARY_REGULAR', description: 'Salary credited in at least 5 of last 6 months', fact: 'cbs.salaryRegularity', operator: 'gte', value: 0.83, severity: 'REFER', segments: ['PAYROLL'], enabled: true },
    { code: 'NTB_INCOME_DOCUMENTED', description: 'New-to-bank income confirmed from payslip or statement', fact: 'income.documented', operator: 'eq', value: true, severity: 'REFER', segments: ['NTB'], enabled: true },
    { code: 'DECLARED_VS_INFLOW', description: 'Declared income no more than 1.5x observed inflows', fact: 'income.declaredToInflowRatio', operator: 'lte', value: 1.5, severity: 'REFER', segments: ['ETB'], enabled: true },
  ],
  scorecard: {
    version: 'EXPERT-1',
    baseScore: 0,
    attributes: [
      { code: 'SEGMENT', label: 'Customer segment', fact: 'segment', type: 'category', nullPoints: 0, defaultPoints: 0,
        bins: [ { values: ['PAYROLL'], points: 150 }, { values: ['ETB'], points: 100 }, { values: ['NTB'], points: 40 } ] },
      { code: 'EMPLOYER_TIER', label: 'Employer tier', fact: 'employer.tier', type: 'category', nullPoints: 20, defaultPoints: 20,
        bins: [ { values: ['GOVERNMENT'], points: 120 }, { values: ['LISTED'], points: 110 }, { values: ['MOU_PARTNER'], points: 100 }, { values: ['SME'], points: 60 }, { values: ['OTHER'], points: 30 } ] },
      { code: 'EMPLOYMENT_MONTHS', label: 'Months with employer', fact: 'applicant.employmentMonths', type: 'range', nullPoints: 0,
        bins: [ { max: 12, points: 20 }, { min: 12, max: 36, points: 50 }, { min: 36, max: 60, points: 80 }, { min: 60, points: 110 } ] },
      { code: 'INCOME', label: 'Assessed monthly income', fact: 'income.assessed', type: 'range', nullPoints: 0,
        bins: [ { max: 500_000, points: 20 }, { min: 500_000, max: 1_000_000, points: 60 }, { min: 1_000_000, max: 2_000_000, points: 90 }, { min: 2_000_000, points: 120 } ] },
      { code: 'RELATIONSHIP', label: 'Months as bank customer', fact: 'cbs.relationshipMonths', type: 'range', nullPoints: 0,
        bins: [ { max: 1, points: 0 }, { min: 1, max: 12, points: 30 }, { min: 12, max: 36, points: 60 }, { min: 36, points: 90 } ] },
      { code: 'SALARY_REGULARITY', label: 'Salary regularity (6m)', fact: 'cbs.salaryRegularity', type: 'range', nullPoints: 0,
        bins: [ { max: 0.5, points: 0 }, { min: 0.5, max: 0.83, points: 40 }, { min: 0.83, points: 80 } ] },
      { code: 'MAX_DPD', label: 'Worst arrears (12m, days)', fact: 'cbs.maxDpd12m', type: 'range', nullPoints: 30,
        bins: [ { max: 1, points: 100 }, { min: 1, max: 31, points: 40 }, { min: 31, points: 0 } ] },
      { code: 'BALANCE_VOLATILITY', label: 'Balance volatility', fact: 'cbs.balanceVolatility', type: 'range', nullPoints: 15,
        bins: [ { max: 0.3, points: 60 }, { min: 0.3, max: 0.7, points: 30 }, { min: 0.7, points: 10 } ] },
      { code: 'AGE', label: 'Age', fact: 'applicant.age', type: 'range', nullPoints: 0,
        bins: [ { max: 26, points: 30 }, { min: 26, max: 36, points: 60 }, { min: 36, max: 51, points: 70 }, { min: 51, points: 50 } ] },
      { code: 'RESIDENCE', label: 'Years at current address', fact: 'applicant.residenceYears', type: 'range', nullPoints: 0,
        bins: [ { max: 2, points: 10 }, { min: 2, max: 5, points: 30 }, { min: 5, points: 50 } ] },
      { code: 'GUARANTORS', label: 'Eligible guarantors', fact: 'guarantor.eligibleCount', type: 'range', nullPoints: 0,
        bins: [ { max: 1, points: 0 }, { min: 1, max: 2, points: 30 }, { min: 2, points: 60 } ] },
    ],
    gradeCutoffs: [
      { grade: 'A', minScore: 750 },
      { grade: 'B', minScore: 620 },
      { grade: 'C', minScore: 500 },
      { grade: 'D', minScore: 400 },
      { grade: 'E', minScore: -1_000_000 },
    ],
  },
  decision: {
    autoDeclineOnKnockout: true,
    autoDeclineGrades: ['E'],
    recommendationByGrade: { A: 'APPROVE', B: 'APPROVE', C: 'REFER', D: 'REFER', E: 'DECLINE' },
  },
  approval: {
    approverCanReduceLimit: true,
    tiers: [
      {
        name: 'Tier 1 (up to 5,000,000)',
        maxAmount: 5_000_000,
        steps: [
          { name: 'Branch manager review', role: 'BRANCH_MANAGER' },
          { name: 'Credit analyst review', role: 'CREDIT_ANALYST' },
          { name: 'Credit manager approval', role: 'CREDIT_MANAGER' },
        ],
      },
      {
        name: 'Tier 2 (up to 15,000,000)',
        maxAmount: 15_000_000,
        steps: [
          { name: 'Branch manager review', role: 'BRANCH_MANAGER' },
          { name: 'Credit analyst review', role: 'CREDIT_ANALYST' },
          { name: 'Credit manager recommendation', role: 'CREDIT_MANAGER' },
          { name: 'Head of credit approval', role: 'CREDIT_HEAD' },
        ],
      },
      {
        name: 'Tier 3 (above 15,000,000)',
        maxAmount: null,
        steps: [
          { name: 'Branch manager review', role: 'BRANCH_MANAGER' },
          { name: 'Credit analyst review', role: 'CREDIT_ANALYST' },
          { name: 'Credit manager recommendation', role: 'CREDIT_MANAGER' },
          { name: 'Head of credit recommendation', role: 'CREDIT_HEAD' },
          { name: 'Credit committee approval', role: 'CREDIT_COMMITTEE' },
        ],
      },
    ],
  },
  review: defaultReviewParams,
  renewal: defaultRenewalParams,
};
