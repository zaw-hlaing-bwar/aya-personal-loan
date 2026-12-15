import { ReactNode, useState } from 'react';
import { api } from '../../lib/api';
import { date, label, mmk } from '../../lib/format';
import type { Application } from '../../lib/types';
import type { RunAction } from '../../pages/ApplicationDetailPage';
import { ApplicantForm, ApplicantFormValue, toPayload } from '../ApplicantForm';
import { Card, KV } from '../ui';

export function ApplicantTab({ app, editable, run }: { app: Application; editable: boolean; run: RunAction }) {
  const [editing, setEditing] = useState<ApplicantFormValue | null>(null);
  const a = app.applicant;

  if (editing) {
    return (
      <Card title="Edit applicant">
        <ApplicantForm value={editing} onChange={setEditing} nrcLocked />
        <div className="actions" style={{ marginTop: 16 }}>
          <button
            className="primary"
            onClick={async () => {
              const { applicant, ...rest } = toPayload(editing);
              const { nrc: _nrc, ...applicantNoNrc } = applicant;
              if (await run(() => api.patch<Application>(`/applications/${app._id}`, { applicant: applicantNoNrc, ...rest }), 'Saved.')) {
                setEditing(null);
              }
            }}
          >
            Save
          </button>
          <button onClick={() => setEditing(null)}>Cancel</button>
        </div>
      </Card>
    );
  }

  // Time in the job as the officer gave it, and the dates only some employment types have.
  const e = a.employment;
  const jobRows: [ReactNode, ReactNode][] = [
    e.joinDate ? ['Date joined current job', date(e.joinDate)] : ['Months with employer', e.employmentMonths],
  ];
  if (e.previousJobStart || e.previousJobEnd) jobRows.push(['Previous job', `${date(e.previousJobStart)} – ${date(e.previousJobEnd)}`]);
  if (e.contractEndDate) jobRows.push(['Contract end date', date(e.contractEndDate)]);

  return (
    <div className="grid cols-2">
      <Card
        title="Customer"
        actions={editable && (
          <button onClick={() => setEditing({ applicant: { ...a }, requestedLimit: app.requestedLimit, tenorMonths: app.tenorMonths ?? null, purpose: app.purpose ?? '' })}>
            Edit
          </button>
        )}
      >
        <KV
          rows={[
            ['Full name', a.fullName],
            ['NRC', <span className="mono">{a.nrc}</span>],
            ['Core banking ID', a.cbsCustomerId ?? <span className="muted">Not a customer (new to bank)</span>],
            ['Date of birth', date(a.dateOfBirth)],
            ['Gender / marital status', `${a.gender ?? '—'} / ${label(a.maritalStatus)}`],
            ['Phone', a.phone],
            ['Mobile registered in own name', a.mobileRegisteredOwnName ? 'Yes' : 'No'],
            ['Email', a.email || '—'],
            ['Address', [a.address?.line, a.address?.township, a.address?.region].filter(Boolean).join(', ') || '—'],
            ['Years at address', a.residenceYears],
            ['Dependents', a.dependents],
          ]}
        />
      </Card>
      <Card title="Employment, income and request">
        <KV
          rows={[
            ['Employer', a.employment.employerName || '—'],
            ['Employment type', label(a.employment.employmentType)],
            ['Position', a.employment.position || '—'],
            ...jobRows,
            ['Payroll account number', a.payrollAccountNo ? <span className="mono">{a.payrollAccountNo}</span> : '—'],
            ['HR confirmation letter date', date(a.hrLetterDate)],
            ['Declared monthly income', mmk(a.declaredMonthlyIncome)],
            ['Confirmed from documents', a.documentedMonthlyIncome ? mmk(a.documentedMonthlyIncome) : '—'],
            ['Payments to other lenders', mmk(a.declaredMonthlyObligations)],
            ['Requested limit', mmk(app.requestedLimit)],
            ['Loan tenor', app.tenorMonths ? `${app.tenorMonths} months` : '—'],
            ['Purpose', app.purpose || '—'],
          ]}
        />
      </Card>
    </div>
  );
}
