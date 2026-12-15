import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, KV, Loading } from '../components/ui';

/**
 * Shape of the product configuration this page reads (backend: productConfig.schema.ts, ProductParams).
 * Everything is optional on purpose: an older stored version may lack a section, and the page must still load.
 */
type Dict<T> = Record<string, T>;
type Condition = { fact?: string; operator?: string; value?: unknown };
type Rule = Condition & {
  code?: string;
  description?: string;
  severity?: string;
  rejectCode?: string;
  when?: Condition[];
  segments?: string[];
  enabled?: boolean;
};
type ScoreBin = { points?: number };
type ScoreAttribute = { code?: string; label?: string; fact?: string; type?: string; bins?: ScoreBin[] };
type Params = {
  product?: { code?: string; name?: string; currency?: string };
  segmentation?: { payrollMinSalaryMonths?: number; etbMinHistoryMonths?: number };
  limits?: { minLimit?: number; maxLimit?: number; roundingUnit?: number; segmentCaps?: Dict<number> };
  eligibility?: {
    salaryMultiple?: number;
    maxInstalmentPctOfSalary?: number;
    eligibleMessageEn?: string;
    belowMinimumRejectCode?: string;
    belowMinimumMessageEn?: string;
  };
  affordability?: { assumedTenorMonths?: number; incomeHaircutPctBySegment?: Dict<number>; obligationBufferPct?: number };
  pricing?: { annualRatePctByGrade?: Dict<number>; maxAnnualRatePct?: number; processingFeePct?: number };
  offer?: { limitValidityMonths?: number; offerExpiryDays?: number };
  guarantor?: {
    minCount?: number;
    maxCount?: number;
    minAge?: number;
    maxAge?: number;
    minMonthlyIncome?: number;
    maxActiveGuarantees?: number;
  };
  rules?: Rule[];
  scorecard?: {
    version?: string;
    baseScore?: number;
    attributes?: ScoreAttribute[];
    gradeCutoffs?: { grade?: string; minScore?: number }[];
  };
  decision?: { autoDeclineOnKnockout?: boolean; autoDeclineGrades?: string[]; recommendationByGrade?: Dict<string> };
  review?: {
    enabled?: boolean;
    frequencyDays?: number;
    autoFreeze?: boolean;
    decreaseTolerancePct?: number;
    increaseThresholdPct?: number;
    maxIncreasePct?: number;
    minMonthsBeforeIncrease?: number;
    increaseEligibleGrades?: string[];
    rules?: Rule[];
  };
  renewal?: { windowDays?: number; copyDocuments?: boolean };
};

const DASH = '—';
const has = (v: unknown): v is number | string | boolean => v !== null && v !== undefined;
/** A value with its unit, or a dash when the setting is missing. */
const val = (v: unknown, unit = '') => (has(v) ? `${v}${unit}` : DASH);
const yesNo = (v: unknown) => (has(v) ? (v ? 'Yes' : 'No') : DASH);
const list = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);
/** "A: 13% · B: 14%" from a keyed setting; a dash when it is missing or empty. */
const pairs = (o: Dict<unknown> | null | undefined, fmt: (v: unknown) => string) => {
  const entries = o && typeof o === 'object' ? Object.entries(o) : [];
  return entries.length ? entries.map(([k, v]) => `${k}: ${fmt(v)}`).join(' · ') : DASH;
};
const names = (v: string[] | null | undefined, empty: string) => list(v).join(', ') || empty;

/** The [min, max] of the enabled "between" rule on a fact (age comes from E01, tenor from E09). */
function ruleRange(rules: Rule[], fact: string): [number, number] | null {
  const r = rules.find((x) => x?.fact === fact && x.operator === 'between' && x.enabled !== false);
  const v = r?.value;
  return Array.isArray(v) && typeof v[0] === 'number' && typeof v[1] === 'number' ? [v[0], v[1]] : null;
}

function RuleTable({ rules, hardSeverity, showRejectCode }: { rules: Rule[]; hardSeverity: string; showRejectCode?: boolean }) {
  if (!rules.length) return <div className="empty">No rules are set up.</div>;
  return (
    <table>
      <thead>
        <tr>
          <th>Code</th><th>Description</th><th>Check</th>
          {showRejectCode && <th>Reject code</th>}
          <th>Type</th><th>Segments</th><th>Enabled</th>
        </tr>
      </thead>
      <tbody>
        {rules.map((r, i) => (
          <tr key={r?.code ?? i}>
            <td className="mono small">{r?.code ?? DASH}</td>
            <td>{r?.description ?? DASH}</td>
            <td className="mono small">{r?.fact} {r?.operator} {JSON.stringify(r?.value ?? null)}</td>
            {showRejectCode && <td className="mono small">{r?.rejectCode ?? DASH}</td>}
            <td><Badge value={r?.severity} tone={r?.severity === hardSeverity ? 'bad' : 'warn'} /></td>
            <td className="small">{names(r?.segments, 'All')}</td>
            <td>{r?.enabled === false ? 'No' : 'Yes'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ProductConfigPage() {
  const { hasRole } = useAuth();
  const active = useAsync(() => api.get<{ version: number; params: Params }>('/config/product/active'), []);
  const versions = useAsync(
    () => api.get<{ version: number; status: string; maker: { name: string }; checker: { name: string }; createdAt: string }[]>('/config/product/versions'),
    [],
  );
  if (active.loading) return <Loading />;
  if (!active.data) return <Alert>{active.error}</Alert>;
  const p: Params = active.data.params ?? {};

  const limits = p.limits ?? {};
  const elig = p.eligibility ?? {};
  const afford = p.affordability ?? {};
  const pricing = p.pricing;
  const offer = p.offer ?? {};
  const guarantor = p.guarantor;
  const decision = p.decision;
  const scorecard = p.scorecard;
  const review = p.review;
  const renewal = p.renewal;
  const rules = list(p.rules);
  const reviewRules = list(review?.rules);
  const cutoffs = list(scorecard?.gradeCutoffs);
  const attributes = list(scorecard?.attributes);

  const age = ruleRange(rules, 'applicant.age');
  const tenor = ruleRange(rules, 'loan.tenorMonths');

  const eligibilityRows: [ReactNode, ReactNode][] = [
    ['Salary multiple', has(elig.salaryMultiple) ? `${elig.salaryMultiple} × monthly salary` : DASH],
    ['Maximum instalment share of salary', has(elig.maxInstalmentPctOfSalary) ? `${elig.maxInstalmentPctOfSalary}% (all instalments, including this loan)` : DASH],
    ['Assumed tenor', has(afford.assumedTenorMonths) ? `${afford.assumedTenorMonths} months (when the application gives none)` : DASH],
    ['Tenor range', tenor ? `${tenor[0]} to ${tenor[1]} months` : DASH],
    ['Age range', age ? `${age[0]} to ${age[1]} years` : DASH],
    ['Income haircut', pairs(afford.incomeHaircutPctBySegment, (v) => `${v}%`)],
    ['Allowance for unseen debts', val(afford.obligationBufferPct, '% added to known instalments')],
    ['Reject code when below minimum', elig.belowMinimumRejectCode ?? DASH],
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Product and credit policy</h1>
          <div className="muted">Active version v{active.data.version}. Every change needs a maker and a different checker.</div>
        </div>
        {hasRole('RISK_ADMIN') && <Link className="btn primary" to="/config/product/edit">Change settings</Link>}
      </div>
      <div className="grid cols-2">
        <Card title="Limits">
          <KV rows={[
            ['Minimum / maximum', `${mmk(limits.minLimit)} / ${mmk(limits.maxLimit)}`],
            ['Rounding', mmk(limits.roundingUnit)],
            ...Object.entries(limits.segmentCaps ?? {}).map(([k, v]) => [`${k} cap`, mmk(v)] as [string, string]),
          ]} />
        </Card>
        <Card title="Eligible amount">
          <KV rows={eligibilityRows} />
          <p className="small muted">The eligible amount is the lower of the product maximum and the salary multiple, reduced until all instalments fit within the salary share. Age and tenor ranges come from the policy rules below.</p>
        </Card>
        {pricing && (
          <Card title="Pricing and offer">
            <KV rows={[
              ['Rate by grade', pairs(pricing.annualRatePctByGrade, (v) => `${v}%`)],
              ['Rate ceiling / fee', `${val(pricing.maxAnnualRatePct, '%')} / ${val(pricing.processingFeePct, '%')}`],
              ['Offer expiry / limit validity', `${val(offer.offerExpiryDays, ' days')} / ${val(offer.limitValidityMonths, ' months')}`],
            ]} />
          </Card>
        )}
        {guarantor && (
          <Card title="Guarantor policy">
            <KV rows={[
              ['Guarantors required', `${val(guarantor.minCount)} to ${val(guarantor.maxCount)}`],
              ['Age', `${val(guarantor.minAge)}–${val(guarantor.maxAge)}`],
              ['Minimum income', mmk(guarantor.minMonthlyIncome)],
              ['Max live guarantees per person', val(guarantor.maxActiveGuarantees)],
            ]} />
          </Card>
        )}
        {decision && (
          <Card title="Decision">
            <KV rows={[
              ['Auto-decline when a knock-out rule fails', yesNo(decision.autoDeclineOnKnockout)],
              ['Auto-decline grades', names(decision.autoDeclineGrades, 'None')],
              ['Recommendation by grade', pairs(decision.recommendationByGrade, (v) => String(v).toLowerCase())],
            ]} />
          </Card>
        )}
        {scorecard && (
          <Card title="Scorecard">
            <KV rows={[
              ['Version', scorecard.version ?? DASH],
              ['Starting score', val(scorecard.baseScore)],
              ['Grade cutoffs', cutoffs.length
                ? cutoffs.map((c) => `${c?.grade ?? '?'} ≥ ${(c?.minScore ?? 0) < 0 ? 0 : c?.minScore}`).join(' · ')
                : DASH],
              ['Scored items', attributes.length || DASH],
            ]} />
          </Card>
        )}
      </div>

      <Card title={`Policy rules (${rules.length})`}>
        <RuleTable rules={rules} hardSeverity="KNOCKOUT" showRejectCode />
        <p className="small muted">Knock-out rules reject the application; Refer rules send it to an officer. The reject code is what the channel and the customer are told when the rule fails.</p>
      </Card>

      {attributes.length > 0 && (
        <Card title={`Scorecard items (${attributes.length})`}>
          <table>
            <thead><tr><th>Code</th><th>Item</th><th>Based on</th><th>Bands</th><th>Points</th></tr></thead>
            <tbody>
              {attributes.map((a, i) => {
                const points = list(a?.bins).map((b) => b?.points).filter((x): x is number => typeof x === 'number');
                return (
                  <tr key={a?.code ?? i}>
                    <td className="mono small">{a?.code ?? DASH}</td>
                    <td>{a?.label ?? DASH}</td>
                    <td className="mono small">{a?.fact ?? DASH}</td>
                    <td>{list(a?.bins).length}</td>
                    <td>{points.length ? `${Math.min(...points)} to ${Math.max(...points)}` : DASH}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {(review || renewal) && (
        <div className="grid cols-2">
          {review && (
            <Card title="Periodic review">
              <KV rows={[
                ['Enabled', yesNo(review.enabled)],
                ['Frequency', has(review.frequencyDays) ? `Every ${review.frequencyDays} days` : DASH],
                ['Auto-freeze on FREEZE rules', yesNo(review.autoFreeze)],
                ['Decrease when capacity falls by', has(review.decreaseTolerancePct) ? `more than ${review.decreaseTolerancePct}%` : DASH],
                ['Increase when capacity rises by', has(review.increaseThresholdPct) ? `at least ${review.increaseThresholdPct}% (max +${val(review.maxIncreasePct)}% at a time)` : DASH],
                ['Increase eligibility', `grades ${names(review.increaseEligibleGrades, DASH)}, after ${val(review.minMonthsBeforeIncrease)} months`],
              ]} />
            </Card>
          )}
          {renewal && (
            <Card title="Renewal">
              <KV rows={[
                ['Renewal window', has(renewal.windowDays) ? `${renewal.windowDays} days before expiry` : DASH],
                ['Copy documents', has(renewal.copyDocuments) ? (renewal.copyDocuments ? 'Yes (verified again)' : 'No') : DASH],
                ['Approval', 'Same assessment and approval chain as a new application'],
              ]} />
            </Card>
          )}
        </div>
      )}

      {review && (
        <Card title={`Review rules (${reviewRules.length})`}>
          <RuleTable rules={reviewRules} hardSeverity="FREEZE" />
          <p className="small muted">FREEZE rules freeze the limit at once (when auto-freeze is on); REVIEW rules send the review to a credit analyst. Segments refer to the segment at approval.</p>
        </Card>
      )}

      <Card title="Version history">
        <table>
          <thead><tr><th>Version</th><th>Status</th><th>Maker</th><th>Checker</th><th>Effective</th></tr></thead>
          <tbody>
            {list(versions.data).map((v) => (
              <tr key={v.version}>
                <td>v{v.version}</td><td><Badge value={v.status} tone={v.status === 'ACTIVE' ? 'ok' : ''} /></td>
                <td>{v.maker?.name}</td><td>{v.checker?.name}</td><td>{dateTime(v.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
