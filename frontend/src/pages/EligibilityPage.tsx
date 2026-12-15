import { Fragment, useRef, useState } from 'react';
import { api, downloadFile, errorText } from '../lib/api';
import { dateTime, label, mmk, num } from '../lib/format';
import type { EligibilityBatch, EligibilityRow } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { Alert, Card, KV, Loading } from '../components/ui';
import { CellBar, compact } from '../components/charts';

/**
 * Eligibility test runs: the E01–E14 rules run over a workbook of test profiles, with each
 * result compared against what the profile was built to show. Test data only, no real customers.
 */

const SOURCE: Record<EligibilityBatch['source'], string> = { IMPORT: 'Imported workbook', GENERATED: 'Generated', RERUN: 'Re-run' };
const TABS = ['Results', 'Test cases', 'Rules', 'Groups', 'Data quality'] as const;
type Tab = (typeof TABS)[number];
interface Filter { outcome: string; code: string; q: string; page: number }
const NO_FILTER: Filter = { outcome: 'all', code: '', q: '', page: 1 };
const PAGE_SIZE = 50;
/** Row highlight from the theme's own colours, so it follows the light and dark themes. */
const SELECTED = { background: 'var(--accent-bg, #eaf2fd)' };
const ONE_LINE = { flexWrap: 'nowrap', flexShrink: 0, whiteSpace: 'nowrap' } as const;

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

export function EligibilityPage() {
  const list = useAsync(() => api.get<EligibilityBatch[]>('/eligibility/batches'), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const currentId = selected ?? list.data?.[0]?._id ?? null;

  /** Runs one page action; when it returns a new run, shows that run. */
  const act = async (name: string, fn: () => Promise<EligibilityBatch | void>) => {
    setBusy(name);
    setError(null);
    setDone(null);
    try {
      const batch = await fn();
      if (batch) {
        setSelected(batch._id);
        setDone(`${batch.batchNumber}: ${num(batch.summary.rows)} profiles checked, ${num(batch.summary.eligible)} eligible, ${num(batch.summary.notEligible)} not eligible.`);
        await list.reload();
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const importFile = (file: File) =>
    act('import', () => {
      const form = new FormData();
      form.append('file', file);
      return api.upload<EligibilityBatch>('/eligibility/batches/import', form);
    });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Eligibility test runs</h1>
          <div className="muted">
            Runs the eligibility rules (E01–E14) over a workbook of test profiles and compares each result with what the profile was built to show. Test data only; no customer or application is created.
          </div>
        </div>
        <div className="actions" style={ONE_LINE}>
          <input
            ref={fileInput}
            type="file"
            accept=".xlsx"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importFile(file);
            }}
          />
          <button className="primary" disabled={!!busy} onClick={() => fileInput.current?.click()}>
            {busy === 'import' ? 'Importing…' : 'Import workbook (.xlsx)'}
          </button>
          <button disabled={!!busy} onClick={() => void act('generate', () => api.post<EligibilityBatch>('/eligibility/batches/generate'))}>
            {busy === 'generate' ? 'Generating…' : 'Generate test data'}
          </button>
          <button
            disabled={!!busy}
            title="The generated test profiles as an Excel workbook, without running them"
            onClick={() => void act('workbook', () => downloadFile('/eligibility/generated.xlsx', 'AYAPay eligibility test data (generated).xlsx'))}
          >
            Download test workbook
          </button>
        </div>
      </div>
      <Alert>{error}</Alert>
      <Alert tone="ok">{done}</Alert>

      <Card title="Test runs">
        <Alert>{list.error}</Alert>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? (
          <div className="empty">No test runs yet. Import a test data workbook, or generate test data to start.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Run</th><th>Name</th><th>Source</th><th className="num">Profiles</th><th className="num">Eligible</th>
                <th className="num">Not eligible</th><th>Against expected</th><th className="num">Settings</th><th>Run by</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((b) => (
                <tr key={b._id} className="clickable" style={b._id === currentId ? SELECTED : undefined} aria-selected={b._id === currentId} onClick={() => setSelected(b._id)}>
                  <td className="mono" style={{ whiteSpace: 'nowrap' }}>{b.batchNumber}</td>
                  <td>{b.name}</td>
                  <td>{SOURCE[b.source]}</td>
                  <td className="num">{num(b.summary.rows)}</td>
                  <td className="num">{num(b.summary.eligible)}</td>
                  <td className="num">{num(b.summary.notEligible)}</td>
                  <td><Expectation e={b.summary.expectation} /></td>
                  <td className="num">v{b.configVersion}</td>
                  <td className="small">{b.createdBy?.name} · {dateTime(b.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {currentId && (
        <BatchDetail
          key={currentId}
          id={currentId}
          busy={busy}
          onRerun={() => void act('rerun', () => api.post<EligibilityBatch>(`/eligibility/batches/${currentId}/rerun`))}
          onExport={(b) => void act('export', () => downloadFile(`/eligibility/batches/${b._id}/export`, `${b.batchNumber}.xlsx`))}
        />
      )}
    </>
  );
}

function Expectation({ e }: { e: EligibilityBatch['summary']['expectation'] }) {
  if (!e.checked) return <span className="muted">No expected results</span>;
  return e.mismatched ? <span className="badge bad">{num(e.mismatched)} mismatched</span> : <span className="badge ok">All {num(e.matched)} match</span>;
}

function BatchDetail({ id, busy, onRerun, onExport }: { id: string; busy: string | null; onRerun: () => void; onExport: (b: EligibilityBatch) => void }) {
  const batch = useAsync(() => api.get<EligibilityBatch>(`/eligibility/batches/${id}`), [id]);
  const [tab, setTab] = useState<Tab>('Results');
  const [filter, setFilter] = useState<Filter>(NO_FILTER);

  if (batch.error) return <Alert>{batch.error}</Alert>;
  if (!batch.data) return <Loading />;
  const b = batch.data;
  const s = b.summary;
  const q = b.quality;
  const caseMismatches = s.testCases.filter((c) => c.match === false).length;
  const errors = q?.issues.filter((i) => i.severity === 'ERROR').length ?? 0;
  const warnings = q?.issues.filter((i) => i.severity === 'WARNING').length ?? 0;
  const showResults = (f: Partial<Filter>) => {
    setFilter({ ...NO_FILTER, ...f });
    setTab('Results');
  };

  return (
    <>
      <div className="page-head" style={{ marginTop: 24 }}>
        <div>
          <h2 style={{ margin: 0 }}><span className="mono">{b.batchNumber}</span> · {b.name}</h2>
          <div className="muted small">
            {SOURCE[b.source]}{b.fileName ? ` (${b.fileName})` : ''} · product settings v{b.configVersion} · {b.createdBy?.name} · {dateTime(b.createdAt)}
          </div>
        </div>
        <div className="actions" style={ONE_LINE}>
          <button disabled={!!busy} title="Runs the same profiles again under the product settings active now, as a new run" onClick={onRerun}>
            {busy === 'rerun' ? 'Running…' : 'Re-run with current settings'}
          </button>
          <button disabled={!!busy} onClick={() => onExport(b)}>{busy === 'export' ? 'Exporting…' : 'Export to Excel'}</button>
        </div>
      </div>

      {s.expectation.checked > 0 && (s.expectation.mismatched > 0 ? (
        <Alert>
          {num(s.expectation.mismatched)} of {num(s.expectation.checked)} profiles did not get the result the test data expects.{' '}
          <button className="link" onClick={() => showResults({ outcome: 'mismatch' })}>Show them</button>
        </Alert>
      ) : (
        <Alert tone="ok">All {num(s.expectation.checked)} results match what the test data expects.</Alert>
      ))}

      <div className="grid cols-3" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="k">Profiles checked</div><div className="v">{num(s.rows)}</div></div>
        <div className="stat"><div className="k">Eligible</div><div className="v">{num(s.eligible)} <span className="small muted">{pct(s.eligible, s.rows)}</span></div></div>
        <div className="stat">
          <div className="k">Not eligible</div>
          <div className="v">{num(s.notEligible)} <span className="small muted">{pct(s.notEligible, s.rows)}{s.referred ? ` · ${num(s.referred)} referred` : ''}</span></div>
        </div>
        <div className="stat"><div className="k">Offered less than requested</div><div className="v">{num(s.reducedOffers)}</div></div>
        <div className="stat"><div className="k">Total amount offered</div><div className="v">{compact(s.totalOffered)} <span className="small muted">MMK</span></div></div>
        <div className="stat">
          <div className="k">Match the expected result</div>
          <div className="v">{s.expectation.checked ? <>{num(s.expectation.matched)} <span className="small muted">of {num(s.expectation.checked)}</span></> : '—'}</div>
        </div>
      </div>

      <div className="tabs">
        {TABS.map((name) => (
          <button key={name} className={tab === name ? 'active' : ''} onClick={() => setTab(name)}>
            {name}
            {name === 'Test cases' && caseMismatches > 0 && <span className="count bad">{caseMismatches}</span>}
            {name === 'Data quality' && errors > 0 && <span className="count bad">{errors}</span>}
            {name === 'Data quality' && errors === 0 && warnings > 0 && <span className="count warn">{warnings}</span>}
          </button>
        ))}
      </div>

      {tab === 'Results' && <Results batchId={b._id} codes={Object.keys(s.rejectCounts).sort()} filter={filter} setFilter={setFilter} />}

      {tab === 'Test cases' && (
        <Card>
          {!s.testCases.length ? <div className="empty">This data has no named test cases.</div> : (
            <table>
              <thead><tr><th>Test case</th><th>Customer</th><th>What it tests</th><th>Expected</th><th>Actual</th><th /></tr></thead>
              <tbody>
                {s.testCases.map((c) => (
                  <tr key={`${c.testCase}-${c.customerId}`} className="clickable" onClick={() => showResults({ q: c.customerId })}>
                    <td className="mono">{c.testCase}</td>
                    <td className="mono">{c.customerId}</td>
                    <td>{c.note}</td>
                    <td className="small">{c.expected}</td>
                    <td className="small">{c.actual}</td>
                    <td><Match match={c.match} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'Rules' && (
        <Card title="Profiles failing each rule">
          {q?.coverage.length ? (
            <>
              <table>
                <thead>
                  <tr><th>Rule</th><th>Reject code</th><th>What it checks</th><th className="num">Failing</th><th style={{ width: '18%' }} /><th className="num">Failing only this rule</th></tr>
                </thead>
                <tbody>
                  {q.coverage.map((c) => (
                    <tr
                      key={c.rule}
                      className={c.rejectCode && c.failing ? 'clickable' : ''}
                      onClick={() => c.rejectCode && c.failing && showResults({ code: c.rejectCode })}
                    >
                      <td className="mono">{c.rule}</td>
                      <td className="mono">{c.rejectCode ?? '—'}</td>
                      <td>{c.description}</td>
                      <td className="num">{num(c.failing)}</td>
                      <td><CellBar value={c.failing} max={Math.max(...q.coverage.map((x) => x.failing))} /></td>
                      <td className="num">{c.failingAlone ? num(c.failingAlone) : <span className="badge warn">none</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="small muted">A rule with no profile failing it alone is not tested on its own by this data. Select a row to see its profiles.</p>
            </>
          ) : (
            <table>
              <thead><tr><th>Reject code</th><th className="num">Profiles</th></tr></thead>
              <tbody>
                {Object.entries(s.rejectCounts).sort().map(([code, count]) => (
                  <tr key={code} className="clickable" onClick={() => showResults({ code })}><td className="mono">{code}</td><td className="num">{num(count)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'Groups' && (
        <>
          <Card title="Results by profile group">
            {!Object.keys(s.groups).length ? <div className="empty">This data does not put profiles into groups.</div> : (
              <table>
                <thead><tr><th>Group</th><th className="num">Profiles</th><th className="num">Eligible</th><th className="num">Match expected</th></tr></thead>
                <tbody>
                  {Object.entries(s.groups).map(([name, g]) => (
                    <tr key={name}>
                      <td>{name}</td>
                      <td className="num">{num(g.total)}</td>
                      <td className="num">{num(g.eligible)}</td>
                      <td className="num">{g.matched === g.total ? num(g.matched) : <span className="badge bad">{num(g.matched)} of {num(g.total)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {!!q?.mix.length && (
            <Card title="Planned mix of profiles">
              <table>
                <thead><tr><th>Kind of profile</th><th className="num">Planned</th><th className="num">In this data</th></tr></thead>
                <tbody>
                  {q.mix.map((m) => (
                    <tr key={m.group}>
                      <td>{m.group}</td>
                      <td className="num">{num(m.planned)}</td>
                      <td className="num">{m.actual === m.planned ? num(m.actual) : <span className="badge warn">{num(m.actual)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="small muted">Counted from the results: eligible, rejected for payroll only (R04), rejected for one other reason, rejected for several.</p>
            </Card>
          )}
        </>
      )}

      {tab === 'Data quality' && (
        !q ? <Card><div className="empty">No data quality report for this run.</div></Card> : (
          <>
            {q.summary.length > 0 && (
              <Card title="Summary">
                <ul style={{ margin: 0, paddingLeft: 18 }}>{q.summary.map((line) => <li key={line}>{line}</li>)}</ul>
              </Card>
            )}
            <Card title="Issues found in the data">
              {!q.issues.length ? <div className="empty">No issues found.</div> : (
                <table>
                  <thead><tr><th>Severity</th><th>Field</th><th>Issue</th><th className="num">Profiles</th><th>Examples</th></tr></thead>
                  <tbody>
                    {q.issues.map((i) => (
                      <tr key={`${i.code}-${i.field}`}>
                        <td><span className={`badge ${i.severity === 'ERROR' ? 'bad' : i.severity === 'WARNING' ? 'warn' : 'info'}`}>{label(i.severity)}</span></td>
                        <td className="mono">{i.field}</td>
                        <td>{i.message}</td>
                        <td className="num">{num(i.count)}</td>
                        <td className="mono small">{i.examples.join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            {q.structure.length > 0 && (
              <Card title="Workbook structure">
                <ul style={{ margin: 0, paddingLeft: 18 }}>{q.structure.map((n) => <li key={`${n.code}-${n.message}`}>{n.message}</li>)}</ul>
              </Card>
            )}
          </>
        )
      )}
    </>
  );
}

function Match({ match }: { match: boolean | null }) {
  if (match === null) return <span className="muted">—</span>;
  return match ? <span className="badge ok">As expected</span> : <span className="badge bad">Mismatch</span>;
}

function Outcome({ r }: { r: EligibilityRow['result'] }) {
  if (!r.eligible) return <span className="badge bad">Not eligible</span>;
  return (
    <>
      <span className={`badge ${r.referred ? 'warn' : 'ok'}`}>{r.referred ? 'Referred' : 'Eligible'}</span>
      {r.reducedOffer && <> <span className="badge warn">Reduced offer</span></>}
    </>
  );
}

function Results({ batchId, codes, filter, setFilter }: { batchId: string; codes: string[]; filter: Filter; setFilter: (f: Filter) => void }) {
  const rows = useAsync(() => {
    const params = new URLSearchParams({ outcome: filter.outcome, page: String(filter.page), pageSize: String(PAGE_SIZE) });
    if (filter.code) params.set('code', filter.code);
    if (filter.q.trim()) params.set('q', filter.q.trim());
    return api.get<{ items: EligibilityRow[]; total: number }>(`/eligibility/batches/${batchId}/results?${params}`);
  }, [batchId, filter.outcome, filter.code, filter.q, filter.page]);
  const [open, setOpen] = useState<string | null>(null);
  const total = rows.data?.total ?? 0;
  const first = (filter.page - 1) * PAGE_SIZE + 1;
  const change = (f: Partial<Filter>) => setFilter({ ...filter, page: 1, ...f });

  return (
    <Card>
      <div className="actions" style={{ marginBottom: 12 }}>
        <select aria-label="Result" value={filter.outcome} onChange={(e) => change({ outcome: e.target.value })}>
          <option value="all">All results</option>
          <option value="eligible">Eligible</option>
          <option value="not_eligible">Not eligible</option>
          <option value="reduced">Offered less than requested</option>
          <option value="mismatch">Different from expected</option>
          <option value="test_cases">Named test cases</option>
        </select>
        <select aria-label="Reject code" value={filter.code} onChange={(e) => change({ code: e.target.value })}>
          <option value="">Any reject code</option>
          {codes.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input aria-label="Customer ID" placeholder="Search customer ID" maxLength={60} value={filter.q} onChange={(e) => change({ q: e.target.value })} style={{ width: 220 }} />
        {(filter.outcome !== 'all' || filter.code || filter.q) && <button className="link" onClick={() => setFilter(NO_FILTER)}>Clear filters</button>}
      </div>
      <Alert>{rows.error}</Alert>
      {!rows.data ? (rows.loading ? <Loading /> : null) : !rows.data.items.length ? <div className="empty">No profiles match these filters.</div> : (
        <>
          <table>
            <thead>
              <tr><th className="num">#</th><th>Customer</th><th>Group</th><th>Result</th><th>Reject codes</th><th className="num">Offered</th><th>Against expected</th></tr>
            </thead>
            <tbody>
              {rows.data.items.map((r) => (
                <Fragment key={r._id}>
                  <tr className="clickable" style={open === r._id ? SELECTED : undefined} aria-expanded={open === r._id} onClick={() => setOpen(open === r._id ? null : r._id)}>
                    <td className="num">{r.seq}</td>
                    <td className="mono">{r.customerId}</td>
                    <td>{r.group ?? '—'}{r.testCase && <> <span className="badge info">{r.testCase}</span></>}</td>
                    <td><Outcome r={r.result} /></td>
                    <td className="mono">{r.result.rejectCodes.join(', ') || '—'}</td>
                    <td className="num">{r.result.eligible ? num(r.result.offeredAmount) : '—'}</td>
                    <td><Match match={r.match} /></td>
                  </tr>
                  {open === r._id && <tr><td colSpan={7} style={{ background: 'var(--panel-2, #f8fafc)' }}><RowDetail r={r} /></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
          <div className="actions" style={{ marginTop: 12, justifyContent: 'space-between' }}>
            <span className="small muted">{num(first)}–{num(Math.min(first + PAGE_SIZE - 1, total))} of {num(total)} profiles. Select a row for the detail.</span>
            <span className="row-buttons">
              <button className="small" disabled={filter.page <= 1} onClick={() => setFilter({ ...filter, page: filter.page - 1 })}>Previous</button>
              <button className="small" disabled={first + PAGE_SIZE > total} onClick={() => setFilter({ ...filter, page: filter.page + 1 })}>Next</button>
            </span>
          </div>
        </>
      )}
    </Card>
  );
}

/** What one profile contained and why it got its result. */
function RowDetail({ r }: { r: EligibilityRow }) {
  const p = r.profile as Record<string, string | number | boolean | null | undefined> & { payrollCredits6m?: number[]; documentsSubmitted?: string[] };
  const text = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
  const yesNo = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : '—');
  const amount = (v: unknown) => (typeof v === 'number' ? mmk(v) : '—');
  return (
    <div style={{ padding: '6px 4px' }}>
      {r.mismatch && <Alert>{r.mismatch}</Alert>}
      {typeof p.note === 'string' && p.note && <p style={{ marginTop: 0 }}><strong>Built to show:</strong> {p.note}</p>}
      {r.result.messages.length > 0 && (
        <>
          <div className="small muted">Messages shown to the customer</div>
          <ul style={{ margin: '4px 0 12px', paddingLeft: 18 }}>
            {r.result.messages.map((m) => (
              <li key={m.rejectCode}><span className="mono">{m.rejectCode}</span> {m.en}<div className="small muted" lang="my">{m.my}</div></li>
            ))}
          </ul>
        </>
      )}
      <div className="grid cols-2">
        <KV rows={[
          ['Result', r.result.eligible ? (r.result.referred ? 'Referred' : 'Eligible') : 'Not eligible'],
          ['Expected', r.expected ? `${label(r.expected.result)}${r.expected.rejectCodes.length ? ` (${r.expected.rejectCodes.join(', ')})` : ''}` : '—'],
          ['Requested amount', amount(p.requestedAmount)],
          ['Eligible amount', r.result.eligible ? mmk(r.result.eligibleAmount) : '—'],
          ['Offered amount', r.result.eligible ? mmk(r.result.offeredAmount) : '—'],
          ['Amount limited by', r.result.eligible ? label(r.result.bindingConstraint) : '—'],
          ['Loan tenor', p.loanTenorMonths ? `${p.loanTenorMonths} months` : '—'],
          ['Existing monthly instalments', amount(p.existingMonthlyInstalments)],
          ['Overdue days', text(p.overdueDays)],
          ['Active personal loans', text(p.activePersonalLoans)],
          ['On watchlist', yesNo(p.watchlistFlag)],
        ]} />
        <KV rows={[
          ['Application date', text(p.applicationDate)],
          ['Date of birth', text(p.dateOfBirth)],
          ['Employment', `${text(p.employmentType)} · ${text(p.occupationType)}`],
          ['Joined current job', text(p.currentJobJoinDate)],
          ['Contract ends', text(p.contractEndDate)],
          ['Payroll source', text(p.payrollSource)],
          ['Payroll credits, 6 months', p.payrollCredits6m?.length ? p.payrollCredits6m.map((c) => num(c)).join(' · ') : '—'],
          ['Declared monthly salary', amount(p.declaredMonthlySalary)],
          ['Mobile in own name', yesNo(p.mobileRegisteredOwnName)],
          ['HR letter date', text(p.hrLetterDate)],
          ['Documents', p.documentsSubmitted?.length ? p.documentsSubmitted.join(', ') : '—'],
        ]} />
      </div>
    </div>
  );
}
