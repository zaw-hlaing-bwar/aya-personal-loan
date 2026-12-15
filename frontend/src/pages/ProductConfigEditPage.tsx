import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { CheckResult, FactDef, Issue, ProductParams } from '../lib/configTypes';
import { GRADES, SEGMENTS } from '../lib/configTypes';
import { diff } from '../lib/diff';
import type { ChangeRequest } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { Alert, Card, Loading, Modal } from '../components/ui';
import { Field, MultiCheck, NumInput, Toggle } from '../components/config/fields';
import { RulesEditor, Update } from '../components/config/RulesEditor';
import { ScorecardEditor } from '../components/config/ScorecardEditor';
import { DocumentsEditor } from '../components/config/ListEditors';
import { ChangeTable } from '../components/config/ChangeTable';
import { ImpactPanel } from '../components/config/ImpactPanel';

const TABS: { id: string; label: string; prefixes: string[] }[] = [
  { id: 'general', label: 'Product & segments', prefixes: ['', 'product', 'segmentation', 'offer'] },
  { id: 'limits', label: 'Limits, grades & pricing', prefixes: ['limits', 'eligibility', 'affordability', 'pricing', 'decision.recommendationByGrade', 'decision.autoDeclineGrades'] },
  { id: 'rules', label: 'Policy rules', prefixes: ['rules', 'decision.autoDeclineOnKnockout'] },
  { id: 'scorecard', label: 'Scorecard', prefixes: ['scorecard'] },
  { id: 'guarantors', label: 'Guarantors', prefixes: ['guarantor'] },
  { id: 'documents', label: 'Documents', prefixes: ['documents'] },
  { id: 'review', label: 'Review & renewal', prefixes: ['review', 'renewal'] },
  { id: 'impact', label: 'Impact preview', prefixes: [] },
  { id: 'json', label: 'JSON', prefixes: [] },
];

const under = (path: string, prefix: string) =>
  prefix === '' ? path === '' : path === prefix || path.startsWith(`${prefix}.`);
const tabOf = (path: string) => TABS.find((t) => t.prefixes.some((p) => under(path, p)))?.id ?? 'general';
const draftKey = (version: number) => `los.configDraft.v${version}`;

/** Eligible-amount settings (rule E14). Missing in versions saved before the eligibility engine. */
const eligOf = (d: ProductParams) => d.eligibility;

export function ProductConfigEditPage() {
  const { hasRole } = useAuth();
  const active = useAsync(() => api.get<{ version: number; params: ProductParams }>('/config/product/active'), []);
  const facts = useAsync(() => api.get<FactDef[]>('/config/facts'), []);
  const pending = useAsync(() => api.get<ChangeRequest[]>('/change-requests?status=PENDING&entityType=PRODUCT_CONFIG'), []);

  const [draft, setDraft] = useState<ProductParams | null>(null);
  const [restored, setRestored] = useState(false);
  const [tab, setTab] = useState('general');
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const seq = useRef(0);

  // Start from the saved draft for this version, if any, otherwise from the active configuration.
  useEffect(() => {
    if (!active.data || draft) return;
    const saved = localStorage.getItem(draftKey(active.data.version));
    if (saved) {
      try {
        setDraft(JSON.parse(saved));
        setRestored(true);
        return;
      } catch {
        localStorage.removeItem(draftKey(active.data.version));
      }
    }
    setDraft(structuredClone(active.data.params));
  }, [active.data, draft]);

  const changes = useMemo(() => (draft && active.data ? diff(active.data.params, draft) : []), [draft, active.data]);

  useEffect(() => {
    if (!draft || !active.data || submitted) return;
    if (changes.length) localStorage.setItem(draftKey(active.data.version), JSON.stringify(draft));
    else localStorage.removeItem(draftKey(active.data.version));
  }, [draft, changes.length, active.data, submitted]);

  // Ask the server to check the draft shortly after each edit. Only the latest answer counts.
  useEffect(() => {
    if (!draft || changes.length === 0) {
      setCheck(null);
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setChecking(true);
      try {
        const r = await api.post<CheckResult>('/config/product/check', draft);
        if (n === seq.current) setCheck(r);
      } catch (e) {
        if (n === seq.current) setCheck({ valid: false, errors: [{ path: '', message: errorText(e) }], warnings: [] });
      } finally {
        if (n === seq.current) setChecking(false);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [draft, changes.length]);

  const update: Update = useCallback((fn) => setDraft((d) => {
    const c = structuredClone(d!);
    fn(c);
    return c;
  }), []);

  const errors = check?.errors ?? [];
  const warnings = check?.warnings ?? [];
  const errMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of errors) if (!m.has(e.path)) m.set(e.path, e.message);
    return m;
  }, [errors]);
  const err = (path: string) => errMap.get(path);
  const issuesUnder = (prefix: string) => errors.filter((e) => under(e.path, prefix));
  const msgsUnder = (prefix: string) => issuesUnder(prefix).map((e) => e.message);
  const countFor = (id: string, list: Issue[]) => list.filter((e) => tabOf(e.path) === id).length;

  if (!hasRole('RISK_ADMIN')) {
    return <Alert>Only risk administrators can propose changes to the product settings. <Link to="/config/product">Back to settings</Link></Alert>;
  }
  if (active.loading || facts.loading || !draft) return active.error || facts.error ? <Alert>{active.error || facts.error}</Alert> : <Loading />;
  const base = active.data!;
  const factList = facts.data ?? [];
  const blocking = pending.data?.[0];

  if (submitted) {
    return (
      <Card title="Change request raised">
        <Alert tone="ok">{submitted} was raised. The new settings take effect only after a different user (risk administrator or head of credit) approves it.</Alert>
        <div className="actions">
          <Link to="/config/change-requests">Go to change requests →</Link>
          <Link to="/config/product">Back to product settings</Link>
        </div>
      </Card>
    );
  }

  const discard = () => {
    if (!window.confirm('Discard all your changes?')) return;
    localStorage.removeItem(draftKey(base.version));
    setDraft(structuredClone(base.params));
    setRestored(false);
  };

  const tabWarnings = warnings.filter((w) => tabOf(w.path) === tab);
  const tabRootErrors = errors.filter((e) => tabOf(e.path) === tab && (e.path === '' || TABS.find((t) => t.id === tab)!.prefixes.includes(e.path)));

  return (
    <div className="config-editor">
      <div className="page-head">
        <div>
          <h1>Change product settings</h1>
          <div className="muted">Editing a copy of v{base.version}. Nothing changes until you submit and a different user approves.</div>
        </div>
        <Link to="/config/product">← Back to settings</Link>
      </div>

      {blocking && (
        <Alert tone="warn">
          {blocking.requestNumber} ({blocking.summary}) is waiting for a checker. A new change can be submitted after it is approved or rejected;
          you can still prepare your changes here. <Link to="/config/change-requests">View change requests →</Link>
        </Alert>
      )}
      {restored && changes.length > 0 && (
        <Alert tone="info">Your unsaved changes from last time were restored. <button className="link" onClick={discard}>Discard them</button></Alert>
      )}

      <div className="tabs" role="tablist">
        {TABS.map((t) => {
          const e = countFor(t.id, errors);
          const w = countFor(t.id, warnings);
          const c = t.prefixes.length === 0 ? 0 : changes.filter((x) => t.prefixes.some((p) => p && (x.path === p || x.path.startsWith(`${p}.`) || x.path.startsWith(`${p}[`)))).length;
          return (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
              {t.label}
              {e > 0 && <span className="count bad" title={`${e} error(s)`}>{e}</span>}
              {e === 0 && w > 0 && <span className="count warn" title={`${w} warning(s)`}>{w}</span>}
              {e === 0 && w === 0 && c > 0 && <span className="count info" title={`${c} change(s)`}>{c}</span>}
            </button>
          );
        })}
      </div>

      {tabRootErrors.map((e, i) => <Alert key={i}>{e.message}</Alert>)}
      {tabWarnings.length > 0 && (
        <Alert tone="warn">
          {tabWarnings.length === 1 ? tabWarnings[0].message : <ul className="tight">{tabWarnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>}
        </Alert>
      )}

      {tab === 'general' && (
        <Card title="Product and segments">
          <div className="form-grid">
            <Field label="Product name" err={err('product.name')} wide>
              <input value={draft.product?.name ?? ''} onChange={(e) => update((d) => { if (d.product) d.product.name = e.target.value; })} />
            </Field>
            <Field label="Product code / currency"><div className="static">{draft.product?.code} · {draft.product?.currency}</div></Field>
            <Field label="Payroll segment: salary months needed (of last 6)" err={err('segmentation.payrollMinSalaryMonths')} hint="Fewer months means more customers count as payroll">
              <NumInput value={draft.segmentation?.payrollMinSalaryMonths} onChange={(v) => update((d) => { if (d.segmentation) d.segmentation.payrollMinSalaryMonths = v ?? 0; })} />
            </Field>
            <Field label="Existing customer: months of account history needed" err={err('segmentation.etbMinHistoryMonths')} hint="Below this, the customer is new-to-bank">
              <NumInput value={draft.segmentation?.etbMinHistoryMonths} onChange={(v) => update((d) => { if (d.segmentation) d.segmentation.etbMinHistoryMonths = v ?? 0; })} />
            </Field>
            <span />
            <Field label="Limit valid for (months)" err={err('offer.limitValidityMonths')}>
              <NumInput value={draft.offer?.limitValidityMonths} onChange={(v) => update((d) => { if (d.offer) d.offer.limitValidityMonths = v ?? 0; })} />
            </Field>
            <Field label="Customer must accept the offer within (days)" err={err('offer.offerExpiryDays')}>
              <NumInput value={draft.offer?.offerExpiryDays} onChange={(v) => update((d) => { if (d.offer) d.offer.offerExpiryDays = v ?? 0; })} />
            </Field>
          </div>
        </Card>
      )}

      {tab === 'limits' && (
        <>
          <Card title="Limit range">
            <div className="form-grid">
              <Field label="Minimum limit (MMK)" err={err('limits.minLimit')} hint="Below this, the application is declined">
                <NumInput group value={draft.limits?.minLimit} invalid={!!err('limits.minLimit')} onChange={(v) => update((d) => { if (d.limits) d.limits.minLimit = v ?? 0; })} />
              </Field>
              <Field label="Maximum limit (MMK)" err={err('limits.maxLimit')}>
                <NumInput group value={draft.limits?.maxLimit} onChange={(v) => update((d) => { if (d.limits) d.limits.maxLimit = v ?? 0; })} />
              </Field>
              <Field label="Round limits down to (MMK)" err={err('limits.roundingUnit')}>
                <NumInput group value={draft.limits?.roundingUnit} onChange={(v) => update((d) => { if (d.limits) d.limits.roundingUnit = v ?? 0; })} />
              </Field>
            </div>
          </Card>
          {eligOf(draft) && (
            <Card title="Eligible amount">
              <div className="form-grid">
                <Field label="Salary multiple (× monthly salary)" err={err('eligibility.salaryMultiple')} hint="The loan can be at most this many months of salary">
                  <NumInput value={eligOf(draft)?.salaryMultiple} invalid={!!err('eligibility.salaryMultiple')} onChange={(v) => update((d) => { const e = eligOf(d); if (e) e.salaryMultiple = v ?? 0; })} />
                </Field>
                <Field label="Maximum instalments (% of monthly salary)" err={err('eligibility.maxInstalmentPctOfSalary')} hint="All monthly instalments, including this loan, must stay within this share of salary">
                  <NumInput value={eligOf(draft)?.maxInstalmentPctOfSalary} invalid={!!err('eligibility.maxInstalmentPctOfSalary')} onChange={(v) => update((d) => { const e = eligOf(d); if (e) e.maxInstalmentPctOfSalary = v ?? 0; })} />
                </Field>
                <Field label="Assumed tenor (months)" err={err('affordability.assumedTenorMonths')} hint="Used when the application does not give a tenor">
                  <NumInput value={draft.affordability?.assumedTenorMonths} invalid={!!err('affordability.assumedTenorMonths')} onChange={(v) => update((d) => { if (d.affordability) d.affordability.assumedTenorMonths = v ?? 0; })} />
                </Field>
              </div>
              <p className="small muted">Eligible amount = the lower of the product maximum and salary × the salary multiple, reduced if needed so that all monthly instalments stay within the salary share.</p>
              <h3>What the customer is told</h3>
              <div className="form-grid cols-2">
                <Field label="When eligible (English)" err={err('eligibility.eligibleMessageEn')} hint="{amount} is replaced by the eligible amount">
                  <textarea value={eligOf(draft)?.eligibleMessageEn ?? ''} onChange={(e) => update((d) => { const x = eligOf(d); if (x) x.eligibleMessageEn = e.target.value; })} />
                </Field>
                <Field label="When eligible (Myanmar)" err={err('eligibility.eligibleMessageMy')} hint="{amount} is replaced by the eligible amount">
                  <textarea lang="my" value={eligOf(draft)?.eligibleMessageMy ?? ''} onChange={(e) => update((d) => { const x = eligOf(d); if (x) x.eligibleMessageMy = e.target.value; })} />
                </Field>
                <Field label="When the amount is below the minimum limit (English)" err={err('eligibility.belowMinimumMessageEn')}>
                  <textarea value={eligOf(draft)?.belowMinimumMessageEn ?? ''} onChange={(e) => update((d) => { const x = eligOf(d); if (x) x.belowMinimumMessageEn = e.target.value; })} />
                </Field>
                <Field label="When the amount is below the minimum limit (Myanmar)" err={err('eligibility.belowMinimumMessageMy')}>
                  <textarea lang="my" value={eligOf(draft)?.belowMinimumMessageMy ?? ''} onChange={(e) => update((d) => { const x = eligOf(d); if (x) x.belowMinimumMessageMy = e.target.value; })} />
                </Field>
                <Field label="Reject code when below the minimum limit" err={err('eligibility.belowMinimumRejectCode')}>
                  <input className={err('eligibility.belowMinimumRejectCode') ? 'invalid mono' : 'mono'} value={eligOf(draft)?.belowMinimumRejectCode ?? ''}
                    onChange={(e) => update((d) => { const x = eligOf(d); if (x) x.belowMinimumRejectCode = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'); })} />
                </Field>
              </div>
            </Card>
          )}
          <div className="grid cols-2">
            <Card title="By segment">
              <table className="edit-table">
                <thead><tr><th>Segment</th><th>Limit cap (MMK)</th><th>Income haircut (%)</th></tr></thead>
                <tbody>
                  {SEGMENTS.map((s) => (
                    <tr key={s}>
                      <td><b>{s}</b></td>
                      <td><NumInput ariaLabel={`${s} cap`} group value={draft.limits?.segmentCaps?.[s]} invalid={!!err(`limits.segmentCaps.${s}`)} onChange={(v) => update((d) => { if (d.limits?.segmentCaps) d.limits.segmentCaps[s] = v ?? 0; })} /></td>
                      <td><NumInput ariaLabel={`${s} haircut`} value={draft.affordability?.incomeHaircutPctBySegment?.[s]} invalid={!!err(`affordability.incomeHaircutPctBySegment.${s}`)} onChange={(v) => update((d) => { if (d.affordability?.incomeHaircutPctBySegment) d.affordability.incomeHaircutPctBySegment[s] = v ?? 0; })} width={90} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="small muted">The haircut lowers the income used for the assessment, because less is known about ETB and NTB income.</p>
            </Card>
            <Card title="Affordability and pricing">
              <div className="form-grid cols-2">
                {!eligOf(draft) && (
                  <Field label="Assumed tenor (months)" err={err('affordability.assumedTenorMonths')} hint="Used when the application does not give a tenor">
                    <NumInput value={draft.affordability?.assumedTenorMonths} onChange={(v) => update((d) => { if (d.affordability) d.affordability.assumedTenorMonths = v ?? 0; })} />
                  </Field>
                )}
                <Field label="Hidden-debt buffer (% of income)" err={err('affordability.obligationBufferPct')} hint="Covers debts at other lenders we cannot see">
                  <NumInput value={draft.affordability?.obligationBufferPct} onChange={(v) => update((d) => { if (d.affordability) d.affordability.obligationBufferPct = v ?? 0; })} />
                </Field>
                <Field label="Interest rate ceiling (% a year)" err={err('pricing.maxAnnualRatePct')}>
                  <NumInput value={draft.pricing?.maxAnnualRatePct} onChange={(v) => update((d) => { if (d.pricing) d.pricing.maxAnnualRatePct = v ?? 0; })} />
                </Field>
                <Field label="Processing fee (%)" err={err('pricing.processingFeePct')}>
                  <NumInput value={draft.pricing?.processingFeePct} onChange={(v) => update((d) => { if (d.pricing) d.pricing.processingFeePct = v ?? 0; })} />
                </Field>
              </div>
            </Card>
          </div>
          <Card title="By risk grade">
            <table className="edit-table">
              <thead>
                <tr><th>Grade</th><th>Interest rate (% a year)</th><th>Recommendation</th><th>Decline automatically</th></tr>
              </thead>
              <tbody>
                {GRADES.map((g) => (
                  <tr key={g}>
                    <td><span className={`grade ${g}`}>{g}</span></td>
                    <td><NumInput ariaLabel={`Grade ${g} rate`} value={draft.pricing?.annualRatePctByGrade?.[g]} invalid={!!err(`pricing.annualRatePctByGrade.${g}`)} width={90} onChange={(v) => update((d) => { if (d.pricing?.annualRatePctByGrade) d.pricing.annualRatePctByGrade[g] = v ?? 0; })} /></td>
                    <td>
                      <select aria-label={`Grade ${g} recommendation`} value={draft.decision?.recommendationByGrade?.[g] ?? ''} onChange={(e) => update((d) => { if (d.decision?.recommendationByGrade) d.decision.recommendationByGrade[g] = e.target.value as 'APPROVE'; })}>
                        <option value="APPROVE">Approve</option><option value="REFER">Refer</option><option value="DECLINE">Decline</option>
                      </select>
                    </td>
                    <td>
                      <input type="checkbox" aria-label={`Decline grade ${g} automatically`} checked={(draft.decision?.autoDeclineGrades ?? []).includes(g)}
                        onChange={(e) => update((d) => { if (!d.decision) return; const cur = d.decision.autoDeclineGrades ?? []; d.decision.autoDeclineGrades = GRADES.filter((x) => (x === g ? e.target.checked : cur.includes(x))); })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="small muted">The grade sets the interest rate and the recommendation. The amount itself comes from the eligible amount settings above.</p>
          </Card>
        </>
      )}

      {tab === 'rules' && (
        <Card title={`Policy rules (${(draft.rules ?? []).length})`}>
          <Toggle checked={!!draft.decision?.autoDeclineOnKnockout} onChange={(v) => update((d) => { if (d.decision) d.decision.autoDeclineOnKnockout = v; })}>
            Decline automatically when a knock-out rule fails (otherwise a person decides)
          </Toggle>
          <p className="small muted">Each rule must pass. A rule limited to some segments is skipped for the others. A rule on a data field with no data fails.</p>
          <RulesEditor rules={draft.rules ?? []} prefix="rules" update={update} facts={factList} err={err} errsUnder={msgsUnder} allowReview={false}
            severities={[['KNOCKOUT', 'Decline (knock-out)'], ['REFER', 'Refer to a person']]} />
        </Card>
      )}

      {tab === 'scorecard' && draft.scorecard && (
        <Card title="Scorecard">
          <ScorecardEditor sc={draft.scorecard} update={update} facts={factList} err={err}
            errsUnder={(p) => issuesUnder(p).filter((e) => !e.path.includes('.bins.')).map((e) => e.message)} />
        </Card>
      )}

      {tab === 'guarantors' && draft.guarantor && (
        <Card title="Guarantor policy">
          <div className="form-grid">
            <Field label="Guarantors required (at least)" err={err('guarantor.minCount')} hint="Must be 1 or more: guarantors are always required">
              <NumInput value={draft.guarantor.minCount} onChange={(v) => update((d) => { d.guarantor.minCount = v ?? 0; })} />
            </Field>
            <Field label="Guarantors allowed (at most)" err={err('guarantor.maxCount')}>
              <NumInput value={draft.guarantor.maxCount} onChange={(v) => update((d) => { d.guarantor.maxCount = v ?? 0; })} />
            </Field>
            <Field label="Minimum monthly income (MMK)" err={err('guarantor.minMonthlyIncome')}>
              <NumInput group value={draft.guarantor.minMonthlyIncome} onChange={(v) => update((d) => { d.guarantor.minMonthlyIncome = v ?? 0; })} />
            </Field>
            <Field label="Minimum age" err={err('guarantor.minAge')}>
              <NumInput value={draft.guarantor.minAge} onChange={(v) => update((d) => { d.guarantor.minAge = v ?? 0; })} />
            </Field>
            <Field label="Maximum age" err={err('guarantor.maxAge')}>
              <NumInput value={draft.guarantor.maxAge} onChange={(v) => update((d) => { d.guarantor.maxAge = v ?? 0; })} />
            </Field>
            <Field label="Live guarantees one person may give" err={err('guarantor.maxActiveGuarantees')} hint="Counts open applications and live limits">
              <NumInput value={draft.guarantor.maxActiveGuarantees} onChange={(v) => update((d) => { d.guarantor.maxActiveGuarantees = v ?? 0; })} />
            </Field>
          </div>
        </Card>
      )}

      {tab === 'documents' && (
        <Card title={`Required documents (${(draft.documents ?? []).length})`}>
          <DocumentsEditor documents={draft.documents ?? []} update={update} err={err} />
        </Card>
      )}

      {tab === 'review' && draft.review && draft.renewal && (
        <>
          <div className="grid cols-2">
            <Card title="Periodic review">
              <Toggle checked={draft.review.enabled} onChange={(v) => update((d) => { d.review.enabled = v; })}>Review live limits automatically</Toggle>
              <Toggle checked={draft.review.autoFreeze} onChange={(v) => update((d) => { d.review.autoFreeze = v; })}>Freeze at once when a freeze rule fails</Toggle>
              <div className="form-grid cols-2" style={{ marginTop: 10 }}>
                <Field label="Review every (days)" err={err('review.frequencyDays')}>
                  <NumInput value={draft.review.frequencyDays} onChange={(v) => update((d) => { d.review.frequencyDays = v ?? 0; })} />
                </Field>
                <Field label="Suggest a decrease when the limit falls by more than (%)" err={err('review.decreaseTolerancePct')}>
                  <NumInput value={draft.review.decreaseTolerancePct} onChange={(v) => update((d) => { d.review.decreaseTolerancePct = v ?? 0; })} />
                </Field>
                <Field label="Suggest an increase when the limit rises by at least (%)" err={err('review.increaseThresholdPct')}>
                  <NumInput value={draft.review.increaseThresholdPct} onChange={(v) => update((d) => { d.review.increaseThresholdPct = v ?? 0; })} />
                </Field>
                <Field label="Largest single increase (%)" err={err('review.maxIncreasePct')}>
                  <NumInput value={draft.review.maxIncreasePct} onChange={(v) => update((d) => { d.review.maxIncreasePct = v ?? 0; })} />
                </Field>
                <Field label="Months before an increase is possible" err={err('review.minMonthsBeforeIncrease')}>
                  <NumInput value={draft.review.minMonthsBeforeIncrease} onChange={(v) => update((d) => { d.review.minMonthsBeforeIncrease = v ?? 0; })} />
                </Field>
                <Field label="Grades that can get an increase" err={err('review.increaseEligibleGrades')}>
                  <MultiCheck options={GRADES} value={draft.review.increaseEligibleGrades ?? []} onChange={(v) => update((d) => { d.review.increaseEligibleGrades = v; })} />
                </Field>
              </div>
            </Card>
            <Card title="Renewal">
              <div className="form-grid cols-2">
                <Field label="Renewal opens (days before expiry)" err={err('renewal.windowDays')}>
                  <NumInput value={draft.renewal.windowDays} onChange={(v) => update((d) => { d.renewal.windowDays = v ?? 0; })} />
                </Field>
              </div>
              <Toggle checked={draft.renewal.copyDocuments} onChange={(v) => update((d) => { d.renewal.copyDocuments = v; })}>
                Copy documents from the previous application (they are verified again)
              </Toggle>
            </Card>
          </div>
          <Card title={`Review rules (${(draft.review.rules ?? []).length})`}>
            <p className="small muted">Checked at each review. Segments mean the segment at approval. Review-only data fields (grade change, income change, months active) are available here.</p>
            <RulesEditor rules={draft.review.rules ?? []} prefix="review.rules" update={update} facts={factList} err={err} errsUnder={msgsUnder} allowReview
              severities={[['FREEZE', 'Freeze the limit'], ['REVIEW', 'Send to an analyst']]} />
          </Card>
        </>
      )}

      {tab === 'impact' && (
        <Card title="Impact preview">
          {changes.length === 0 ? <div className="empty">Make a change first, then preview its effect on recent applications.</div>
            : errors.length > 0 ? <Alert>Fix the {errors.length} problem(s) shown on the other tabs before previewing the impact.</Alert>
            : <ImpactPanel params={draft} />}
        </Card>
      )}

      {tab === 'json' && <JsonTab draft={draft} onApply={(p) => setDraft(p)} />}

      <div className="save-bar">
        <span>
          {changes.length === 0 ? <span className="muted">No changes yet</span> : <b>{changes.length} change{changes.length === 1 ? '' : 's'}</b>}
          {checking && <span className="muted"> · checking…</span>}
          {!checking && errors.length > 0 && <span className="fail"> · {errors.length} to fix</span>}
          {!checking && errors.length === 0 && warnings.length > 0 && <span style={{ color: 'var(--warn)' }}> · {warnings.length} warning{warnings.length === 1 ? '' : 's'}</span>}
          {!checking && check?.valid && warnings.length === 0 && <span className="pass"> · all checks pass</span>}
        </span>
        <span className="actions">
          {errors.length > 0 && (
            <button type="button" onClick={() => setTab(tabOf(errors[0].path))}>Show first problem</button>
          )}
          <button type="button" onClick={discard} disabled={changes.length === 0}>Discard</button>
          <button type="button" className="primary" disabled={changes.length === 0 || errors.length > 0 || checking || !check || !!blocking} onClick={() => setReviewing(true)}>
            Review and submit
          </button>
        </span>
      </div>

      {reviewing && (
        <SubmitDialog
          version={base.version}
          changes={changes}
          warnings={warnings}
          draft={draft}
          onClose={() => setReviewing(false)}
          onDone={(n) => {
            localStorage.removeItem(draftKey(base.version));
            setReviewing(false);
            setSubmitted(n);
          }}
        />
      )}
    </div>
  );
}

function JsonTab({ draft, onApply }: { draft: ProductParams; onApply: (p: ProductParams) => void }) {
  const [text, setText] = useState(() => JSON.stringify(draft, null, 2));
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  return (
    <Card title="Whole configuration as JSON">
      <p className="small muted">For changes the forms do not cover. Applying replaces the form contents; the same checks run before you can submit.</p>
      <Alert>{error}</Alert>
      <Alert tone="ok">{ok && 'Applied to the form.'}</Alert>
      <textarea className="code" value={text} spellCheck={false} onChange={(e) => { setText(e.target.value); setOk(false); }} aria-label="Configuration JSON" />
      <div className="actions" style={{ marginTop: 10 }}>
        <button type="button" className="primary" onClick={() => {
          try {
            onApply(JSON.parse(text));
            setError(null);
            setOk(true);
          } catch (e) {
            setError(`Not valid JSON: ${(e as Error).message}`);
          }
        }}>Apply to the form</button>
        <button type="button" onClick={() => { setText(JSON.stringify(draft, null, 2)); setError(null); }}>Reload from the form</button>
      </div>
    </Card>
  );
}

function SubmitDialog({ version, changes, warnings, draft, onClose, onDone }: {
  version: number;
  changes: ReturnType<typeof diff>;
  warnings: Issue[];
  draft: ProductParams;
  onClose: () => void;
  onDone: (requestNumber: string) => void;
}) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const cr = await api.post<{ requestNumber: string }>('/change-requests', { entityType: 'PRODUCT_CONFIG', action: 'UPDATE', payload: draft, comment });
      onDone(cr.requestNumber);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Modal title={`Submit v${version} → v${version + 1} for approval`} onClose={onClose}>
      <Alert>{error}</Alert>
      <h3>What changes ({changes.length})</h3>
      <ChangeTable changes={changes} />
      <p className="small muted">Tip: the Impact preview tab shows how these settings would have changed recent decisions. The checker can run it too.</p>
      {warnings.length > 0 && (
        <>
          <h3>Warnings (the checker sees these too)</h3>
          <ul className="tight warn-list">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </>
      )}
      <label className="field" style={{ marginTop: 12 }}>
        Reason for the change (required)
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. Risk committee decision of 12 Dec: raise the hidden-debt buffer" />
      </label>
      <div className="actions" style={{ marginTop: 12 }}>
        <button className="primary" disabled={busy || comment.trim().length < 5} onClick={submit}>Submit for approval</button>
        <button onClick={onClose}>Keep editing</button>
      </div>
    </Modal>
  );
}
