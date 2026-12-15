import { useState } from 'react';
import { api } from '../lib/api';
import { label, mmk } from '../lib/format';
import { useT } from '../lib/i18n';
import { NrcHint, NrcInput } from './NrcField';
import { useAsync } from '../lib/useAsync';
import type { Applicant, Employer, PreAssessment } from '../lib/types';
import { Alert } from './ui';

export interface ApplicantFormValue {
  applicant: Applicant;
  requestedLimit: number;
  purpose: string;
}

export const emptyApplicant = (): ApplicantFormValue => ({
  applicant: {
    fullName: '', nrc: '', dateOfBirth: '', gender: undefined, maritalStatus: undefined, phone: '', email: '',
    address: { line: '', township: '', region: '' }, residenceYears: 0, dependents: 0,
    employment: { employerId: null, employerName: '', employmentType: 'SALARIED', position: '', employmentMonths: 0 },
    declaredMonthlyIncome: 0, declaredMonthlyObligations: 0, documentedMonthlyIncome: null,
  },
  requestedLimit: 0,
  purpose: '',
});

/** A formal application prefilled from a pre-assessment, asking for the top of its indicative range. */
export function fromPreAssessment(pre: PreAssessment): ApplicantFormValue {
  const empty = emptyApplicant();
  return {
    ...empty,
    applicant: { ...empty.applicant, ...pre.applicant, employment: { ...empty.applicant.employment, ...pre.applicant.employment } },
    requestedLimit: pre.indicativeRange?.max ?? 0,
  };
}

interface CbsLookup {
  customerId: string;
  fullName: string;
  dateOfBirth: string;
  phone: string;
  customerSince: string;
  payroll: { employerCode: string; employerName: string } | null;
  features: { avgMonthlyInflow: number | null; avgSalary: number | null; internalMonthlyObligations: number; currentDpd: number | null };
}

export function ApplicantForm({
  value,
  onChange,
  nrcLocked,
  essentialOnly,
}: {
  value: ApplicantFormValue;
  onChange: (v: ApplicantFormValue) => void;
  nrcLocked?: boolean;
  /** Pre-assessment: only the fields the eligibility check uses. */
  essentialOnly?: boolean;
}) {
  const employers = useAsync(() => api.get<Employer[]>('/employers'), []);
  const [lookup, setLookup] = useState<CbsLookup | null>(null);
  const [lookupMsg, setLookupMsg] = useState<string | null>(null);
  const a = value.applicant;
  const t = useT();

  const set = (patch: Partial<Applicant>) => onChange({ ...value, applicant: { ...a, ...patch } });
  const setEmp = (patch: Partial<Applicant['employment']>) => set({ employment: { ...a.employment, ...patch } });
  const setAddr = (patch: Partial<NonNullable<Applicant['address']>>) => set({ address: { ...a.address, ...patch } });
  const numIn = (v: string) => (v === '' ? 0 : Number(v));

  const doLookup = async () => {
    setLookupMsg(null);
    setLookup(null);
    try {
      const c = await api.get<CbsLookup>(`/core-banking/customers?nrc=${encodeURIComponent(a.nrc)}`);
      setLookup(c);
      const emp = c.payroll ? employers.data?.find((e) => e.code === c.payroll!.employerCode) : undefined;
      onChange({
        ...value,
        applicant: {
          ...a,
          fullName: a.fullName || c.fullName,
          dateOfBirth: a.dateOfBirth || c.dateOfBirth,
          phone: a.phone || c.phone,
          employment: emp
            ? { ...a.employment, employerId: emp._id, employerName: emp.name, employmentType: emp.tier === 'GOVERNMENT' ? 'GOVERNMENT' : 'SALARIED' }
            : a.employment,
        },
      });
    } catch {
      setLookupMsg(t('Not found in core banking: this will be treated as a new-to-bank customer.'));
    }
  };

  return (
    <>
      <h3>{t('Customer')}</h3>
      <div className="form-grid">
        <label className="field">
          {t('NRC')}
          <div className="actions" style={{ flexWrap: 'nowrap' }}>
            <NrcInput value={a.nrc} disabled={nrcLocked} onChange={(v) => set({ nrc: v })} style={{ flex: 1 }} />
            {!nrcLocked && (
              <button type="button" className="small" onClick={doLookup} disabled={!a.nrc}>{t('Look up')}</button>
            )}
          </div>
          {!nrcLocked && <NrcHint value={a.nrc} />}
        </label>
        <label className="field span-2">
          {t('Full name')}
          <input value={a.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        </label>
        {(lookup || lookupMsg) && (
          <div className="span-3">
            {lookup ? (
              <Alert tone="info">
                {t('Existing customer {id} since {since}', { id: lookup.customerId, since: lookup.customerSince })}
                {lookup.payroll ? ` · ${t('payroll via {employer}', { employer: lookup.payroll.employerName })}` : ''}
                {' · '}{t('avg inflow {amount}', { amount: mmk(lookup.features.avgMonthlyInflow) })}
                {' · '}{t('bank obligations {amount}/month', { amount: mmk(lookup.features.internalMonthlyObligations) })}
                {lookup.features.currentDpd ? ` · ⚠ ${t('currently {days} days overdue', { days: lookup.features.currentDpd })}` : ''}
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
        {!essentialOnly && (
          <>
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
          </>
        )}
        <label className="field">
          {t('Mobile phone')}
          <input value={a.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="09xxxxxxxxx" />
        </label>
        {!essentialOnly && (
          <label className="field">
            {t('Email')}
            <input value={a.email ?? ''} onChange={(e) => set({ email: e.target.value })} />
          </label>
        )}
        <label className="field">
          {t('Dependents')}
          <input type="number" min={0} value={a.dependents} onChange={(e) => set({ dependents: numIn(e.target.value) })} />
        </label>
        {!essentialOnly && (
          <>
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
          </>
        )}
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
            <option value="SALARIED">{t('Salaried')}</option><option value="GOVERNMENT">{t('Government')}</option><option value="SELF_EMPLOYED">{t('Self-employed')}</option>
          </select>
        </label>
        <label className="field">
          {t('Position')}
          <input value={a.employment.position ?? ''} onChange={(e) => setEmp({ position: e.target.value })} />
        </label>
        <label className="field">
          {t('Months with employer')}
          <input type="number" min={0} value={a.employment.employmentMonths} onChange={(e) => setEmp({ employmentMonths: numIn(e.target.value) })} />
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
        {!essentialOnly && (
          <label className="field">
            {t('Income confirmed from payslip/statement (MMK)')}
            <input
              type="number" min={0} value={a.documentedMonthlyIncome ?? ''} placeholder={t('Optional; needed for new-to-bank')}
              onChange={(e) => set({ documentedMonthlyIncome: e.target.value === '' ? null : Number(e.target.value) })}
            />
          </label>
        )}
      </div>

      {!essentialOnly && (
        <>
          <h3>{t('Request')}</h3>
          <div className="form-grid">
            <label className="field">
              {t('Requested limit (MMK)')}
              <input type="number" min={0} step={100000} value={value.requestedLimit} onChange={(e) => onChange({ ...value, requestedLimit: numIn(e.target.value) })} />
            </label>
            <label className="field span-2">
              {t('Purpose')}
              <input value={value.purpose} onChange={(e) => onChange({ ...value, purpose: e.target.value })} />
            </label>
          </div>
        </>
      )}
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
      employment: { ...a.employment, employerId: a.employment.employerId || null },
    },
    requestedLimit: v.requestedLimit,
    purpose: v.purpose || undefined,
  };
}
