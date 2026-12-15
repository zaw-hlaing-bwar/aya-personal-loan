/**
 * Builders for unit tests of the assessment engine: an AssessmentInput for a mock
 * core-banking customer, with the AYAPay eligibility data (E01–E14) filled in so that
 * every eligibility rule passes unless a test changes it.
 */
import type { AssessmentInput, EmployerSnapshot } from '../src/modules/assessment/engine.js';
import type { EligibilityInput } from '../src/modules/assessment/eligibility.js';
import { requiredApplicantDocuments } from '../src/modules/assessment/eligibility.js';
import { deriveFeatures } from '../src/modules/assessment/features.js';
import type { CbsFeatures } from '../src/modules/assessment/features.js';
import { MockCoreBankingAdapter } from '../src/modules/corebanking/mockCoreBanking.js';
import { defaultProductParams as P } from '../src/modules/config/defaultProductConfig.js';

export const NOW = new Date('2026-12-15T10:00:00Z');
export const cbsMock = new MockCoreBankingAdapter(() => NOW);

export const moe: EmployerSnapshot = {
  id: 'e1', code: 'GOV-MOE', name: 'Ministry of Education', tier: 'GOVERNMENT',
  isPayrollPartner: true, exposureCap: null, currentExposure: 0,
};

export const cleanScreening = { negativeListHit: false, negativeListMatches: [], sanctionsHit: false, sanctionsMatches: [] };

export const goodGuarantor = {
  guarantorId: 'g1', fullName: 'G', nrc: '12/BAHANA(N)999999', age: 45, monthlyIncome: 800_000,
  negativeListHit: false, sanctionsHit: false, activeGuarantees: 0, cbsCurrentDpd: null, cbsHasWrittenOff: null,
  eligible: true, reasons: [],
};

const daysBefore = (d: Date, days: number) => new Date(d.getTime() - days * 86_400_000);

/** Eligibility data that passes E01–E13 for a payroll customer whose features are `cbs`. */
export function eligibilityFor(cbs: CbsFeatures, nrc: string, over: Partial<EligibilityInput> = {}): EligibilityInput {
  return {
    applicationDate: NOW,
    dateOfBirth: new Date('1988-06-01'),
    nrc,
    accountHolderNrc: nrc,
    payrollAccountNo: '00000100101',
    payrollAccountActive: true,
    mobileRegisteredOwnName: true,
    payrollMonths: cbs.payrollMonths,
    declaredSalary: 700_000,
    employmentType: 'GOVERNMENT',
    currentJobJoinDate: new Date('2021-12-01'),
    previousJobStart: null,
    previousJobEnd: null,
    contractEndDate: null,
    tenorMonths: 24,
    requestedAmount: 5_000_000,
    existingLoan: cbs.activeFacilityCount > 0,
    overdueDays: cbs.currentDpd ?? 0,
    activePersonalLoans: cbs.activePersonalLoans,
    existingMonthlyInstalments: cbs.internalMonthlyObligations,
    hrLetterDate: daysBefore(NOW, 10),
    documentsSubmitted: requiredApplicantDocuments(P, 'PAYROLL').map((d) => d.type),
    watchlist: false,
    ...over,
  };
}

/**
 * An assessment input for the mock customer with `nrc`. The eligibility data follows
 * the other fields (declared income, requested limit, screening) unless given in `elig`.
 */
export async function inputFor(
  nrc: string,
  over: Partial<Omit<AssessmentInput, 'eligibility'>> = {},
  elig: Partial<EligibilityInput> = {},
): Promise<AssessmentInput> {
  const cbs = deriveFeatures(await cbsMock.findCustomerByNrc(nrc), NOW);
  const base: Omit<AssessmentInput, 'eligibility'> = {
    now: NOW,
    configVersion: 1,
    applicant: {
      age: 38, employmentMonths: 60, residenceYears: 6, dependents: 2,
      declaredMonthlyIncome: 700_000, declaredMonthlyObligations: 0, documentedMonthlyIncome: null,
    },
    requestedLimit: 5_000_000,
    employer: moe,
    cbs,
    screening: cleanScreening,
    guarantors: [goodGuarantor],
    ...over,
  };
  return {
    ...base,
    eligibility: eligibilityFor(cbs, nrc, {
      declaredSalary: base.applicant.declaredMonthlyIncome,
      requestedAmount: base.requestedLimit,
      existingMonthlyInstalments: cbs.internalMonthlyObligations + base.applicant.declaredMonthlyObligations,
      watchlist: base.screening.negativeListHit || base.screening.sanctionsHit,
      ...elig,
    }),
  };
}
