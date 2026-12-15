import { useState } from 'react';
import { api } from '../lib/api';
import { mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import type { Applicant, Employer } from '../lib/types';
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
}: {
  value: ApplicantFormValue;
  onChange: (v: ApplicantFormValue) => void;
  nrcLocked?: boolean;
}) {
  const employers = useAsync(() => api.get<Employer[]>('/employers'), []);
  const [lookup, setLookup] = useState<CbsLookup | null>(null);
  const [lookupMsg, setLookupMsg] = useState<string | null>(null);
  const a = value.applicant;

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
      setLookupMsg('Not found in core banking: this will be treated as a new-to-bank customer.');
    }
  };

  return (
    <>
      <h3>Customer</h3>
      <div className="form-grid">
        <label className="field">
          NRC (e.g. 12/BAHANA(N)123456)
          <div className="actions" style={{ flexWrap: 'nowrap' }}>
            <input value={a.nrc} disabled={nrcLocked} onChange={(e) => set({ nrc: e.target.value.toUpperCase() })} style={{ flex: 1 }} />
            {!nrcLocked && (
              <button type="button" className="small" onClick={doLookup} disabled={!a.nrc}>Look up</button>
            )}
          </div>
        </label>
        <label className="field span-2">
          Full name
          <input value={a.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        </label>
        {(lookup || lookupMsg) && (
          <div className="span-3">
            {lookup ? (
              <Alert tone="info">
                Existing customer {lookup.customerId} since {lookup.customerSince}
                {lookup.payroll ? ` · payroll via ${lookup.payroll.employerName}` : ''} · avg inflow{' '}
                {mmk(lookup.features.avgMonthlyInflow)} · bank obligations {mmk(lookup.features.internalMonthlyObligations)}/month
                {lookup.features.currentDpd ? ` · ⚠ currently ${lookup.features.currentDpd} days overdue` : ''}
              </Alert>
            ) : (
              <Alert tone="warn">{lookupMsg}</Alert>
            )}
          </div>
        )}
        <label className="field">
          Date of birth
          <input type="date" value={a.dateOfBirth?.slice(0, 10) ?? ''} onChange={(e) => set({ dateOfBirth: e.target.value })} />
        </label>
        <label className="field">
          Gender
          <select value={a.gender ?? ''} onChange={(e) => set({ gender: e.target.value || undefined })}>
            <option value="">—</option><option value="M">Male</option><option value="F">Female</option><option value="OTHER">Other</option>
          </select>
        </label>
        <label className="field">
          Marital status
          <select value={a.maritalStatus ?? ''} onChange={(e) => set({ maritalStatus: e.target.value || undefined })}>
            <option value="">—</option>
            {['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED'].map((m) => <option key={m} value={m}>{m.toLowerCase()}</option>)}
          </select>
        </label>
        <label className="field">
          Mobile phone
          <input value={a.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="09xxxxxxxxx" />
        </label>
        <label className="field">
          Email
          <input value={a.email ?? ''} onChange={(e) => set({ email: e.target.value })} />
        </label>
        <label className="field">
          Dependents
          <input type="number" min={0} value={a.dependents} onChange={(e) => set({ dependents: numIn(e.target.value) })} />
        </label>
        <label className="field span-2">
          Address
          <input value={a.address?.line ?? ''} onChange={(e) => setAddr({ line: e.target.value })} />
        </label>
        <label className="field">
          Township
          <input value={a.address?.township ?? ''} onChange={(e) => setAddr({ township: e.target.value })} />
        </label>
        <label className="field">
          Region / state
          <input value={a.address?.region ?? ''} onChange={(e) => setAddr({ region: e.target.value })} />
        </label>
        <label className="field">
          Years at address
          <input type="number" min={0} value={a.residenceYears} onChange={(e) => set({ residenceYears: numIn(e.target.value) })} />
        </label>
      </div>

      <h3>Employment and income</h3>
      <div className="form-grid">
        <label className="field">
          Employer (from employer master)
          <select
            value={a.employment.employerId ?? ''}
            onChange={(e) => {
              const emp = employers.data?.find((x) => x._id === e.target.value);
              setEmp({ employerId: e.target.value || null, employerName: emp?.name ?? a.employment.employerName });
            }}
          >
            <option value="">Not in list / other</option>
            {employers.data?.map((e) => <option key={e._id} value={e._id}>{e.name} ({e.tier.toLowerCase()})</option>)}
          </select>
        </label>
        <label className="field">
          Employer name
          <input value={a.employment.employerName ?? ''} onChange={(e) => setEmp({ employerName: e.target.value })} />
        </label>
        <label className="field">
          Employment type
          <select value={a.employment.employmentType} onChange={(e) => setEmp({ employmentType: e.target.value })}>
            <option value="SALARIED">Salaried</option><option value="GOVERNMENT">Government</option><option value="SELF_EMPLOYED">Self-employed</option>
          </select>
        </label>
        <label className="field">
          Position
          <input value={a.employment.position ?? ''} onChange={(e) => setEmp({ position: e.target.value })} />
        </label>
        <label className="field">
          Months with employer
          <input type="number" min={0} value={a.employment.employmentMonths} onChange={(e) => setEmp({ employmentMonths: numIn(e.target.value) })} />
        </label>
        <span />
        <label className="field">
          Declared monthly income (MMK)
          <input type="number" min={0} value={a.declaredMonthlyIncome} onChange={(e) => set({ declaredMonthlyIncome: numIn(e.target.value) })} />
        </label>
        <label className="field">
          Monthly payments to other lenders (MMK)
          <input type="number" min={0} value={a.declaredMonthlyObligations} onChange={(e) => set({ declaredMonthlyObligations: numIn(e.target.value) })} />
        </label>
        <label className="field">
          Income confirmed from payslip/statement (MMK)
          <input
            type="number" min={0} value={a.documentedMonthlyIncome ?? ''} placeholder="Optional; needed for new-to-bank"
            onChange={(e) => set({ documentedMonthlyIncome: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
      </div>

      <h3>Request</h3>
      <div className="form-grid">
        <label className="field">
          Requested limit (MMK)
          <input type="number" min={0} step={100000} value={value.requestedLimit} onChange={(e) => onChange({ ...value, requestedLimit: numIn(e.target.value) })} />
        </label>
        <label className="field span-2">
          Purpose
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
      employment: { ...a.employment, employerId: a.employment.employerId || null },
    },
    requestedLimit: v.requestedLimit,
    purpose: v.purpose || undefined,
  };
}
