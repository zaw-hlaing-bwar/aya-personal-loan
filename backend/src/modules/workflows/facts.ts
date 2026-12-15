import type { Assessment } from '../assessment/engine.js';
import type { Facts } from '../assessment/rules.js';

/** What application-approval routes can test: the assessment and the application. */
export function applicationFacts(
  a: Assessment,
  app: { requestedLimit: number; type?: string | null; applicant?: { employment?: { employmentType?: string | null } | null } | null },
): Facts {
  const f: Facts = {
    amount: a.limit.finalLimit,
    requestedAmount: app.requestedLimit,
    segment: a.segment,
    grade: a.score.grade,
    recommendation: a.recommendation,
    referred: a.referTriggered,
    reducedOffer: !!a.limit.reducedOffer,
    applicationType: app.type ?? 'NEW',
    employerTier: a.employer?.tier ?? null,
    employmentType: app.applicant?.employment?.employmentType ?? null,
    payrollSources: (a.facts?.['payroll.sources'] as string | undefined) ?? null,
  };
  for (const r of a.ruleResults) f[`rule.${r.code}`] = !r.applicable ? 'NOT_APPLICABLE' : r.passed ? 'PASSED' : 'FAILED';
  return f;
}
