import { useRef, useState } from 'react';
import { api, ApiError, errorText } from '../lib/api';
import { EMPLOYMENT_TYPES, isContract, needsPreviousJob } from '../lib/employment';
import { label, mmk } from '../lib/format';
import { useT } from '../lib/i18n';
import { NrcHint, NrcInput } from './NrcField';
import { useAsync } from '../lib/useAsync';
import type { Applicant, Employer } from '../lib/types';
import { Alert } from './ui';

export interface ApplicantFormValue {
  applicant: Applicant;
  requestedLimit: number;
  /** Loan tenor in months (rule E09). */
  tenorMonths: number | null;
  purpose: string;
}

export const emptyApplicant = (): ApplicantFormValue => ({
  applicant: {
    fullName: '', nrc: '', dateOfBirth: '', gender: undefined, maritalStatus: undefined, phone: '', email: '',
    address: { line: '', township: '', region: '' }, residenceYears: 0, dependents: 0,
    employment: {
      employerId: null, employerName: '', employmentType: 'SALARIED', position: '', employmentMonths: 0,
      joinDate: null, previousJobStart: null, previousJobEnd: null, contractEndDate: null,
    },
    payrollAccountNo: '', mobileRegisteredOwnName: false, hrLetterDate: null,
    declaredMonthlyIncome: 0, declaredMonthlyObligations: 0, documentedMonthlyIncome: null,
  },
  requestedLimit: 0,
  tenorMonths: 24,
  purpose: '',
});

interface CbsLookup {
  customerId: string;
  fullName: string;
  nrc: string;
  dateOfBirth: string;
  phone: string;
  gender: 'M' | 'F' | null;
  email: string | null;
  address: { line: string; township: string; region: string } | null;
  customerSince: string;
  payroll: { employerCode: string; employerName: string } | null;
  features: { avgMonthlyInflow: number | null; avgSalary: number | null; internalMonthlyObligations: number; currentDpd: number | null };
}

export function ApplicantForm({
  value,
  onChange,
  nrcLocked,
}: {
  value: ApplicantFormValue;
  onChange: (v: ApplicantFormValue) => void;
  nrcLocked?: boolean;
}) {
  const employers = useAsync(() => api.get<Employer[]>('/employers'), []);
  const [lookup, setLookup] = useState<CbsLookup | null>(null);
  const [lookupMsg, setLookupMsg] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  /** Phone of the last look-up, so leaving the field again does not overwrite the officer's edits. */
  const lookedUp = useRef('');
  /** The form as it is now: the reply arrives after a delay, and must not undo what was typed meanwhile. */
  const latest = useRef(value);
  latest.current = value;
  const a = value.applicant;
  const t = useT();

  const set = (patch: Partial<Applicant>) => onChange({ ...value, applicant: { ...a, ...patch } });
  const setEmp = (patch: Partial<Applicant['employment']>) => set({ employment: { ...a.employment, ...patch } });
  const setAddr = (patch: Partial<NonNullable<Applicant['address']>>) => set({ address: { ...a.address, ...patch } });
  const numIn = (v: string) => (v === '' ? 0 : Number(v));
  /** A date input for an optional date kept as YYYY-MM-DD (or an ISO date from the server), null when empty. */
  const dateIn = (value: string | null | undefined, onPick: (v: string | null) => void) => (
    <input type="date" value={value?.slice(0, 10) ?? ''} onChange={(e) => onPick(e.target.value || null)} />
  );

  /** Fills the form from AYA Pay: every field AYA Pay holds, except an NRC already typed (flagged if it differs). */
  const doLookup = async (force = false) => {
    const phone = a.phone.trim();
    if (!phone || looking || (!force && phone === lookedUp.current)) return;
    lookedUp.current = phone;
    setLookupMsg(null);
    setLookup(null);
    setLooking(true);
    try {
      const c = await api.get<CbsLookup>(`/core-banking/customers?phone=${encodeURIComponent(phone)}`);
      setLookup(c);
      const cur = latest.current;
      const ap = cur.applicant;
      const emp = c.payroll ? employers.data?.find((e) => e.code === c.payroll!.employerCode) : undefined;
      onChange({
        ...cur,
        applicant: {
          ...ap,
          phone: c.phone,
          fullName: c.fullName || ap.fullName,
          nrc: ap.nrc || c.nrc,
          dateOfBirth: c.dateOfBirth || ap.dateOfBirth,
          gender: c.gender ?? ap.gender,
          email: c.email || ap.email,
          address: {
            line: c.address?.line || ap.address?.line || '',
            township: c.address?.township || ap.address?.township || '',
            region: c.address?.region || ap.address?.region || '',
          },
          employment: emp
            ? { ...ap.employment, employerId: emp._id, employerName: emp.name, employmentType: emp.tier === 'GOVERNMENT' ? 'GOVERNMENT' : 'SALARIED' }
            : ap.employment,
        },
      });
    } catch (err) {
      setLookupMsg(err instanceof ApiError && err.status === 404
        ? t('Not found in core banking: this will be treated as a new-to-bank customer.')
        : errorText(err));
    } finally {
      setLooking(false);
    }
  };

  return (
    <>
      <h3>{t('Customer')}</h3>
      <div className="form-grid">
        <label className="field">
          {t('Mobile phone')}
          <div className="actions" style={{ flexWrap: 'nowrap' }}>
            <input
              value={a.phone}
              onChange={(e) => set({ phone: e.target.value })}
              placeholder="09xxxxxxxxx"
              style={{ flex: 1 }}
              onBlur={nrcLocked ? undefined : () => doLookup()}
              onKeyDown={nrcLocked ? undefined : (e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  doLookup(true);
                }
              }}
            />
            {!nrcLocked && (
              <button type="button" className="small" onClick={() => doLookup(true)} disabled={!a.phone || looking}>
                {looking ? t('Looking up…') : t('Look up')}
              </button>
            )}
          </div>
        </label>
        <label className="field">
          {t('NRC')}
          <NrcInput value={a.nrc} disabled={nrcLocked} onChange={(v) => set({ nrc: v })} />
          {!nrcLocked && <NrcHint value={a.nrc} />}
        </label>
        <label className="field">
          {t('Full name')}
          <input value={a.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        </label>
        {(lookup || lookupMsg) && (
          <div className="span-3">
            {lookup ? (
              <Alert tone="info">
                {t('Filled from AYA Pay: customer {id} since {since}', { id: lookup.customerId, since: lookup.customerSince })}
                {lookup.payroll ? ` · ${t('payroll via {employer}', { employer: lookup.payroll.employerName })}` : ''}
                {' · '}{t('avg inflow {amount}', { amount: mmk(lookup.features.avgMonthlyInflow) })}
                {' · '}{t('bank obligations {amount}/month', { amount: mmk(lookup.features.internalMonthlyObligations) })}
                {lookup.features.currentDpd ? ` · ⚠ ${t('currently {days} days overdue', { days: lookup.features.currentDpd })}` : ''}
                {lookup.nrc && a.nrc && lookup.nrc !== a.nrc ? ` · ⚠ ${t('AYA Pay NRC {nrc} differs from the NRC entered', { nrc: lookup.nrc })}` : ''}
              </Alert>
            ) : (
              <Alert tone="warn">{lookupMsg}</Alert>
            )}
          </div>
        )}
        <label className="field">
          {t('Date of birth')}
          <input type="date" value={a.dateOfBirth?.slice(0, 10) ?? ''} onChange={(e) => set({ dateOfBirth: e.target.value })} />
        </label>
        <label className="field">
          {t('Gender')}
          <select value={a.gender ?? ''} onChange={(e) => set({ gender: e.target.value || undefined })}>
            <option value="">—</option><option value="M">{t('Male')}</option><option value="F">{t('Female')}</option><option value="OTHER">{t('Other')}</option>
          </select>
        </label>
        <label className="field">
          {t('Marital status')}
          <select value={a.maritalStatus ?? ''} onChange={(e) => set({ maritalStatus: e.target.value || undefined })}>
            <option value="">—</option>
            {['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED'].map((m) => <option key={m} value={m}>{t(label(m))}</option>)}
          </select>
        </label>
        <label className="field">
          {t('Email')}
          <input value={a.email ?? ''} onChange={(e) => set({ email: e.target.value })} />
        </label>
        <label className="field">
          {t('Dependents')}
          <input type="number" min={0} value={a.dependents} onChange={(e) => set({ dependents: numIn(e.target.value) })} />
        </label>
        <label className="actions span-3" style={{ flexWrap: 'nowrap' }}>
          <input type="checkbox" checked={!!a.mobileRegisteredOwnName} onChange={(e) => set({ mobileRegisteredOwnName: e.target.checked })} />
          <span>{t('The mobile number is registered in the customer’s own name')}</span>
        </label>
        <label className="field span-2">
          {t('Address')}
          <input value={a.address?.line ?? ''} onChange={(e) => setAddr({ line: e.target.value })} />
        </label>
        <label className="field">
          {t('Township')}
          <input value={a.address?.township ?? ''} onChange={(e) => setAddr({ township: e.target.value })} />
        </label>
        <label className="field">
          {t('Region / state')}
          <input value={a.address?.region ?? ''} onChange={(e) => setAddr({ region: e.target.value })} />
        </label>
        <label className="field">
          {t('Years at address')}
          <input type="number" min={0} value={a.residenceYears} onChange={(e) => set({ residenceYears: numIn(e.target.value) })} />
        </label>
      </div>

      <h3>{t('Employment and income')}</h3>
      <div className="form-grid">
        <label className="field">
          {t('Employer (from employer master)')}
          <select
            value={a.employment.employerId ?? ''}
            onChange={(e) => {
              const emp = employers.data?.find((x) => x._id === e.target.value);
              setEmp({ employerId: e.target.value || null, employerName: emp?.name ?? a.employment.employerName });
            }}
          >
            <option value="">{t('Not in list / other')}</option>
            {employers.data?.map((e) => <option key={e._id} value={e._id}>{e.name} ({t(label(e.tier))})</option>)}
          </select>
        </label>
        <label className="field">
          {t('Employer name')}
          <input value={a.employment.employerName ?? ''} onChange={(e) => setEmp({ employerName: e.target.value })} />
        </label>
        <label className="field">
          {t('Employment type')}
          <select value={a.employment.employmentType} onChange={(e) => setEmp({ employmentType: e.target.value })}>
            {EMPLOYMENT_TYPES.map(([code, text]) => <option key={code} value={code}>{t(text)}</option>)}
          </select>
        </label>
        <label className="field">
          {t('Position')}
          <input value={a.employment.position ?? ''} onChange={(e) => setEmp({ position: e.target.value })} />
        </label>
        <label className="field">
          {t('Date joined current job')}
          {dateIn(a.employment.joinDate, (joinDate) => setEmp({ joinDate }))}
        </label>
        <label className="field">
          {t('Months with employer')}
          <input
            type="number" min={0} value={a.employment.employmentMonths ?? ''} disabled={!!a.employment.joinDate}
            onChange={(e) => setEmp({ employmentMonths: numIn(e.target.value) })}
          />
          {a.employment.joinDate && <span className="small muted">{t('Worked out from the join date')}</span>}
        </label>
        {needsPreviousJob(a.employment.employmentType, a.employment.joinDate) && (
          <>
            <label className="field">
              {t('Previous job: start date')}
              {dateIn(a.employment.previousJobStart, (previousJobStart) => setEmp({ previousJobStart }))}
            </label>
            <label className="field">
              {t('Previous job: end date')}
              {dateIn(a.employment.previousJobEnd, (previousJobEnd) => setEmp({ previousJobEnd }))}
            </label>
            <span />
          </>
        )}
        {isContract(a.employment.employmentType) && (
          <>
            <label className="field">
              {t('Contract end date')}
              {dateIn(a.employment.contractEndDate, (contractEndDate) => setEmp({ contractEndDate }))}
            </label>
            <span />
            <span />
          </>
        )}
        <label className="field">
          {t('Payroll account number (11 digits)')}
          <input
            inputMode="numeric" className="mono" value={a.payrollAccountNo ?? ''}
            onChange={(e) => set({ payrollAccountNo: e.target.value.replace(/\D/g, '').slice(0, 20) })}
          />
        </label>
        <label className="field">
          {t('HR confirmation letter date')}
          {dateIn(a.hrLetterDate, (hrLetterDate) => set({ hrLetterDate }))}
        </label>
        <span />
        <label className="field">
          {t('Declared monthly income (MMK)')}
          <input type="number" min={0} value={a.declaredMonthlyIncome} onChange={(e) => set({ declaredMonthlyIncome: numIn(e.target.value) })} />
        </label>
        <label className="field">
          {t('Monthly payments to other lenders (MMK)')}
          <input type="number" min={0} value={a.declaredMonthlyObligations} onChange={(e) => set({ declaredMonthlyObligations: numIn(e.target.value) })} />
        </label>
        <label className="field">
          {t('Income confirmed from payslip/statement (MMK)')}
          <input
            type="number" min={0} value={a.documentedMonthlyIncome ?? ''} placeholder={t('Optional; needed for new-to-bank')}
            onChange={(e) => set({ documentedMonthlyIncome: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
      </div>

      <h3>{t('Request')}</h3>
      <div className="form-grid">
        <label className="field">
          {t('Requested limit (MMK)')}
          <input type="number" min={0} step={100000} value={value.requestedLimit} onChange={(e) => onChange({ ...value, requestedLimit: numIn(e.target.value) })} />
        </label>
        <label className="field">
          {t('Loan tenor (months)')}
          <input
            type="number" min={1} max={120} value={value.tenorMonths ?? ''}
            onChange={(e) => onChange({ ...value, tenorMonths: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label className="field">
          {t('Purpose')}
          <input value={value.purpose} onChange={(e) => onChange({ ...value, purpose: e.target.value })} />
        </label>
      </div>
    </>
  );
}

/** Strips empty optional strings so the API validation is not tripped by "". */
export function toPayload(v: ApplicantFormValue) {
  const a = v.applicant;
  return {
    applicant: {
      ...a,
      email: a.email || undefined,
      gender: a.gender || undefined,
      maritalStatus: a.maritalStatus || undefined,
      cbsCustomerId: undefined,
      employment: {
        ...a.employment,
        employerId: a.employment.employerId || null,
        // Dates that the chosen employment type does not ask for are not sent on.
        previousJobStart: needsPreviousJob(a.employment.employmentType, a.employment.joinDate) ? a.employment.previousJobStart || null : null,
        previousJobEnd: needsPreviousJob(a.employment.employmentType, a.employment.joinDate) ? a.employment.previousJobEnd || null : null,
        contractEndDate: isContract(a.employment.employmentType) ? a.employment.contractEndDate || null : null,
      },
    },
    requestedLimit: v.requestedLimit,
    tenorMonths: v.tenorMonths ?? undefined,
    purpose: v.purpose || undefined,
  };
}
