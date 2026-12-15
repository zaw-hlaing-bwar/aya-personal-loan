/**
 * Reads and writes eligibility test data as Excel. Reading is tolerant: it accepts the
 * original "Test Data.xlsx" layout (template rows under the header, merged and unnamed
 * columns) and reports what it had to work around, so the data team can fix the source.
 */
import ExcelJS from 'exceljs';
import { PAYROLL_SOURCES, type PayrollSource } from '../assessment/eligibility.js';
import type { EligibilityProfile } from './profile.js';

export interface StructureNote {
  code: string;
  message: string;
}

export interface ReadResult {
  profiles: EligibilityProfile[];
  /** Excel row number of each profile (1-based, as shown in Excel). */
  rowNumbers: number[];
  /** Per-profile values that could not be read, by index into profiles. */
  cellProblems: Map<number, { field: string; message: string }[]>;
  structure: StructureNote[];
  sheetName: string;
}

type Key = keyof EligibilityProfile | 'age' | 'combinedLoan' | 'combinedCompany' | 'combinedPrevJob';

const HEADERS: Record<string, Key> = {
  customer_id: 'customerId',
  application_date: 'applicationDate',
  payroll_account_no: 'payrollAccountNo',
  account_holder_name: 'accountHolderName',
  nrc_no: 'nrcNo',
  account_holder_nrc: 'accountHolderNrc',
  mobile_no: 'mobileNo',
  mobile_registered_own_name: 'mobileRegisteredOwnName',
  date_of_birth: 'dateOfBirth',
  age: 'age',
  marital_status: 'maritalStatus',
  dependents: 'dependents',
  relationship_with_aya: 'relationshipWithAya',
  payroll_source: 'payrollSource',
  payroll_sources_6m: 'payrollSources6m',
  payroll_credits_6m: 'payrollCredits6m',
  payroll_consecutive_months: 'payrollConsecutiveMonths',
  aya_payroll_flag: 'ayaPayrollFlag',
  declared_monthly_salary: 'declaredMonthlySalary',
  employment_type: 'employmentType',
  current_job_join_date: 'currentJobJoinDate',
  previous_job_start: 'previousJobStart',
  previous_job_end: 'previousJobEnd',
  previous_job_start_previous_job_end: 'combinedPrevJob',
  contract_end_date: 'contractEndDate',
  company_name: 'companyName',
  occupation_type: 'occupationType',
  company_name_occupation_type: 'combinedCompany',
  loan_tenor_months: 'loanTenorMonths',
  requested_amount: 'requestedAmount',
  existing_aya_loan: 'existingAyaLoan',
  overdue_days: 'overdueDays',
  active_personal_loans: 'activePersonalLoans',
  existing_aya_loan_overdue_days_active_personal_loans: 'combinedLoan',
  existing_monthly_instalments: 'existingMonthlyInstalments',
  hr_letter_date: 'hrLetterDate',
  documents_submitted: 'documentsSubmitted',
  watchlist_flag: 'watchlistFlag',
  group: 'group',
  test_case: 'testCase',
  expected_result: 'expectedResult',
  expected_reject_codes: 'expectedRejectCodes',
  expected_reduced_offer: 'expectedReducedOffer',
  note: 'note',
};

const REQUIRED: Key[] = [
  'customerId', 'applicationDate', 'payrollAccountNo', 'nrcNo', 'accountHolderNrc', 'mobileRegisteredOwnName',
  'dateOfBirth', 'payrollSource', 'payrollCredits6m', 'declaredMonthlySalary', 'employmentType', 'loanTenorMonths',
  'requestedAmount', 'hrLetterDate', 'documentsSubmitted', 'watchlistFlag',
];

const normHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** Plain value of an exceljs cell. */
function plain(v: ExcelJS.CellValue): string | number | boolean | Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'object') {
    if ('result' in v) return plain(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return null;
  }
  return String(v);
}

const text = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? dayOf(v) ?? '' : String(v));

/** Excel dates arrive as UTC midnight. */
function dayOf(v: unknown): string | null | undefined {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, '0')}-${String(v.getUTCDate()).padStart(2, '0')}`;
  }
  const s = text(v).trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); // d/m/yyyy
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return undefined; // unreadable
}

function num(v: unknown): number | null | undefined {
  if (v === null || v === undefined || text(v).trim() === '') return null;
  const n = typeof v === 'number' ? v : Number(text(v).replace(/[, ]/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

function bool(v: unknown): boolean | null | undefined {
  if (typeof v === 'boolean') return v;
  const s = text(v).trim().toLowerCase();
  if (!s) return null;
  if (['true', 'yes', 'y', '1'].includes(s)) return true;
  if (['false', 'no', 'n', '0'].includes(s)) return false;
  return undefined;
}

const list = (v: unknown) =>
  text(v)
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Rows under the header that describe the columns rather than hold a customer. */
function isTemplateRow(cells: Map<Key, unknown>): boolean {
  const id = text(cells.get('customerId')).trim().toLowerCase();
  if (['text', 'unique synthetic id', 'all', ''].includes(id)) return true;
  const nrc = text(cells.get('nrcNo')).trim().toLowerCase();
  const name = text(cells.get('accountHolderName')).trim().toLowerCase();
  return nrc === 'synthetic nrc' || name === 'synthetic name';
}

export async function readProfiles(buffer: Buffer | ArrayBuffer): Promise<ReadResult> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as ArrayBuffer);
  } catch {
    // The library's own message is about zip internals; say what the user can act on.
    throw new Error('the file is not a valid Excel .xlsx workbook');
  }
  const structure: StructureNote[] = [];

  // The sheet whose header row has customer_id.
  let ws: ExcelJS.Worksheet | undefined;
  let headerRowNo = 0;
  for (const sheet of wb.worksheets) {
    for (let r = 1; r <= Math.min(sheet.rowCount, 20) && !ws; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= row.cellCount; c++) {
        if (normHeader(text(plain(row.getCell(c).value))) === 'customer_id') {
          ws = sheet;
          headerRowNo = r;
          break;
        }
      }
    }
    if (ws) break;
  }
  if (!ws) throw new Error('No sheet has a customer_id column');

  const header = ws.getRow(headerRowNo);
  const colKey = new Map<number, Key>();
  const unnamed: number[] = [];
  const lastCol = Math.max(header.cellCount, ws.columnCount);
  for (let c = 1; c <= lastCol; c++) {
    const raw = text(plain(header.getCell(c).value)).trim();
    const key = raw ? HEADERS[normHeader(raw)] : undefined;
    if (key) colKey.set(c, key);
    else if (raw) structure.push({ code: 'UNKNOWN_COLUMN', message: `Column "${raw}" is not a known field and was ignored` });
    else unnamed.push(c);
  }
  const keyCol = new Map([...colKey].map(([c, k]) => [k, c]));

  // "company_name, occupation_type" in one header with the occupation in the unnamed column next to it.
  const companyCol = keyCol.get('combinedCompany');
  const occupationCol = companyCol && unnamed.includes(companyCol + 1) ? companyCol + 1 : undefined;
  if (companyCol) {
    structure.push({
      code: 'MERGED_HEADER',
      message: occupationCol
        ? 'Header "company_name, occupation_type" covers two columns; the occupation column has no header of its own'
        : 'company_name and occupation_type share one column',
    });
  }
  if (keyCol.has('combinedLoan')) {
    structure.push({
      code: 'MERGED_COLUMN',
      message: 'existing_aya_loan, overdue_days and active_personal_loans are packed into one cell (e.g. "No, 0, 0"): give each its own column',
    });
  }
  if (keyCol.has('combinedPrevJob')) {
    structure.push({ code: 'MERGED_COLUMN', message: 'previous_job_start and previous_job_end share one column' });
  }
  const has = (k: Key) => keyCol.has(k) || (k === 'companyName' && !!companyCol) || (k === 'occupationType' && !!occupationCol);
  const missingCols = REQUIRED.filter((k) => !has(k));
  if (!has('previousJobStart') && !has('combinedPrevJob')) missingCols.push('previousJobStart', 'previousJobEnd');
  if (!has('existingAyaLoan') && !has('combinedLoan')) missingCols.push('existingAyaLoan');
  if (missingCols.length) {
    structure.push({ code: 'MISSING_COLUMNS', message: `Columns missing: ${missingCols.join(', ')}` });
  }
  if (!has('payrollSources6m')) {
    structure.push({
      code: 'NO_SOURCE_PER_MONTH',
      message: 'Only one payroll_source per customer: a history split between AYA Bank and AYAPay (TC06) cannot be written. Add payroll_sources_6m.',
    });
  }

  const profiles: EligibilityProfile[] = [];
  const rowNumbers: number[] = [];
  const cellProblems = new Map<number, { field: string; message: string }[]>();
  const templateRows: number[] = [];
  const strayCols = new Set<number>();

  for (let r = headerRowNo + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const cells = new Map<Key, unknown>();
    let any = false;
    for (const [c, k] of colKey) {
      const v = plain(row.getCell(c).value);
      if (v !== null && text(v).trim() !== '') any = true;
      cells.set(k, v);
    }
    if (!any) continue;
    if (isTemplateRow(cells)) {
      templateRows.push(r);
      continue;
    }
    for (const c of unnamed) {
      if (c !== occupationCol && plain(row.getCell(c).value) !== null) strayCols.add(c);
    }

    const problems: { field: string; message: string }[] = [];
    const get = (k: Key) => cells.get(k);
    const asDay = (k: Key, field: string) => {
      const v = get(k);
      const d = dayOf(v);
      if (d === undefined) problems.push({ field, message: `"${text(v)}" is not a date` });
      return d ?? null;
    };
    const asNum = (v: unknown, field: string) => {
      const n = num(v);
      if (n === undefined) problems.push({ field, message: `"${text(v)}" is not a number` });
      return n ?? null;
    };
    const asBool = (v: unknown, field: string) => {
      const b = bool(v);
      if (b === undefined) problems.push({ field, message: `"${text(v)}" is not true/false` });
      return b ?? null;
    };

    let existingAyaLoan: boolean | null;
    let overdueDays: number | null;
    let activePersonalLoans: number | null;
    if (keyCol.has('combinedLoan')) {
      const parts = list(get('combinedLoan'));
      existingAyaLoan = asBool(parts[0], 'existing_aya_loan');
      overdueDays = asNum(parts[1], 'overdue_days');
      activePersonalLoans = asNum(parts[2], 'active_personal_loans');
    } else {
      existingAyaLoan = asBool(get('existingAyaLoan'), 'existing_aya_loan');
      overdueDays = asNum(get('overdueDays'), 'overdue_days');
      activePersonalLoans = asNum(get('activePersonalLoans'), 'active_personal_loans');
    }
    let previousJobStart = asDay('previousJobStart', 'previous_job_start');
    let previousJobEnd = asDay('previousJobEnd', 'previous_job_end');
    if (keyCol.has('combinedPrevJob')) {
      const parts = list(get('combinedPrevJob'));
      previousJobStart = dayOf(parts[0]) ?? null;
      previousJobEnd = dayOf(parts[1]) ?? null;
    }

    const creditsRaw = get('payrollCredits6m');
    const credits = typeof creditsRaw === 'number' ? [creditsRaw] : list(creditsRaw).map((s) => Number(s.replace(/\s/g, '')));
    if (credits.some((n) => !Number.isFinite(n))) problems.push({ field: 'payroll_credits_6m', message: `"${text(creditsRaw)}" is not a list of amounts` });
    const sourcesRaw = get('payrollSources6m');
    let sources: (PayrollSource | null)[] | null = null;
    if (sourcesRaw !== undefined && text(sourcesRaw).trim()) {
      sources = list(sourcesRaw).map((s) => {
        const code = s.replace(/\s+/g, '').toUpperCase();
        if (code === 'AYABANK') return 'AYA_BANK';
        return (PAYROLL_SOURCES as readonly string[]).includes(code) ? (code as PayrollSource) : null;
      });
    }
    const expected = text(get('expectedResult')).trim().toUpperCase().replace(/\s+/g, '_');

    profiles.push({
      customerId: text(get('customerId')).trim(),
      applicationDate: asDay('applicationDate', 'application_date'),
      payrollAccountNo: text(get('payrollAccountNo')).trim(),
      accountHolderName: text(get('accountHolderName')),
      nrcNo: text(get('nrcNo')),
      accountHolderNrc: text(get('accountHolderNrc')),
      mobileNo: text(get('mobileNo')),
      mobileRegisteredOwnName: asBool(get('mobileRegisteredOwnName'), 'mobile_registered_own_name'),
      dateOfBirth: asDay('dateOfBirth', 'date_of_birth'),
      maritalStatus: text(get('maritalStatus')),
      dependents: asNum(get('dependents'), 'dependents'),
      relationshipWithAya: text(get('relationshipWithAya')),
      payrollSource: text(get('payrollSource')),
      payrollCredits6m: credits.filter((n) => Number.isFinite(n)),
      payrollSources6m: sources,
      payrollConsecutiveMonths: asNum(get('payrollConsecutiveMonths'), 'payroll_consecutive_months'),
      ayaPayrollFlag: text(get('ayaPayrollFlag')).trim() || null,
      declaredMonthlySalary: asNum(get('declaredMonthlySalary'), 'declared_monthly_salary'),
      employmentType: text(get('employmentType')),
      currentJobJoinDate: asDay('currentJobJoinDate', 'current_job_join_date'),
      previousJobStart,
      previousJobEnd,
      contractEndDate: asDay('contractEndDate', 'contract_end_date'),
      companyName: text(get(companyCol ? 'combinedCompany' : 'companyName')),
      occupationType: occupationCol ? text(plain(row.getCell(occupationCol).value)) : text(get('occupationType')),
      loanTenorMonths: asNum(get('loanTenorMonths'), 'loan_tenor_months'),
      requestedAmount: asNum(get('requestedAmount'), 'requested_amount'),
      existingAyaLoan,
      overdueDays,
      activePersonalLoans,
      existingMonthlyInstalments: asNum(get('existingMonthlyInstalments'), 'existing_monthly_instalments'),
      hrLetterDate: asDay('hrLetterDate', 'hr_letter_date'),
      documentsSubmitted: list(get('documentsSubmitted')),
      watchlistFlag: asBool(get('watchlistFlag'), 'watchlist_flag'),
      ...(get('group') ? { group: text(get('group')) } : {}),
      ...(get('testCase') ? { testCase: text(get('testCase')) } : {}),
      ...(expected === 'ELIGIBLE' || expected === 'NOT_ELIGIBLE' ? { expectedResult: expected } : {}),
      ...(get('expectedRejectCodes') !== undefined && text(get('expectedRejectCodes')).trim()
        ? { expectedRejectCodes: list(get('expectedRejectCodes')) }
        : expected ? { expectedRejectCodes: [] } : {}),
      ...(bool(get('expectedReducedOffer')) !== null && bool(get('expectedReducedOffer')) !== undefined
        ? { expectedReducedOffer: bool(get('expectedReducedOffer')) as boolean }
        : {}),
      ...(get('note') ? { note: text(get('note')) } : {}),
    });
    rowNumbers.push(r);
    if (problems.length) cellProblems.set(profiles.length - 1, problems);
  }

  if (templateRows.length) {
    structure.push({
      code: 'TEMPLATE_ROWS',
      message: `Rows ${templateRows.join(', ')} under the header describe the columns (type, example, description, rule) and were skipped. Keep them on a separate sheet.`,
    });
  }
  if (strayCols.size) {
    structure.push({ code: 'STRAY_VALUES', message: `Values in ${strayCols.size} column(s) without a header were ignored` });
  }
  return { profiles, rowNumbers, cellProblems, structure, sheetName: ws.name };
}

// ---------------------------------------------------------------- writing

export interface ColumnSpec {
  header: string;
  type: string;
  rule: string;
  value: (p: EligibilityProfile) => string | number | boolean | Date | null;
  width?: number;
}

const day = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);
const yesNo = (b: boolean | null | undefined) => (b === null || b === undefined ? null : b ? 'Yes' : 'No');
const SOURCE_LABEL: Record<PayrollSource, string> = { AYA_BANK: 'AYA Bank', AYAPAY: 'AYAPay' };

/** Columns of the corrected file: the sheet's fields, one value per column. */
export const COLUMNS: ColumnSpec[] = [
  { header: 'customer_id', type: 'Text', rule: 'All', value: (p) => p.customerId, width: 13 },
  { header: 'application_date', type: 'Date', rule: 'E01, E04, E11', value: (p) => day(p.applicationDate), width: 12 },
  { header: 'payroll_account_no', type: 'Text (11 digits)', rule: 'E05', value: (p) => p.payrollAccountNo, width: 14 },
  { header: 'account_holder_name', type: 'Text', rule: 'E05', value: (p) => p.accountHolderName, width: 20 },
  { header: 'nrc_no', type: 'Text', rule: 'E02', value: (p) => p.nrcNo, width: 22 },
  { header: 'account_holder_nrc', type: 'Text', rule: 'E02', value: (p) => p.accountHolderNrc, width: 22 },
  { header: 'mobile_no', type: 'Text', rule: 'E03', value: (p) => p.mobileNo, width: 13 },
  { header: 'mobile_registered_own_name', type: 'True / false', rule: 'E03', value: (p) => p.mobileRegisteredOwnName },
  { header: 'date_of_birth', type: 'Date', rule: 'E01', value: (p) => day(p.dateOfBirth), width: 12 },
  { header: 'marital_status', type: 'Text', rule: 'Info only', value: (p) => p.maritalStatus },
  { header: 'dependents', type: 'Number', rule: 'Info only', value: (p) => p.dependents },
  { header: 'relationship_with_aya', type: 'Text', rule: 'Info only', value: (p) => p.relationshipWithAya },
  { header: 'payroll_source', type: 'Text', rule: 'E04', value: (p) => p.payrollSource, width: 18 },
  {
    header: 'payroll_sources_6m', type: 'List of 6 sources, oldest first', rule: 'E04',
    value: (p) => (p.payrollSources6m ? p.payrollSources6m.map((s) => (s ? SOURCE_LABEL[s] : '-')).join(', ') : null), width: 30,
  },
  { header: 'payroll_credits_6m', type: 'List of 6 monthly amounts, oldest first (0 = none)', rule: 'E04, E06', value: (p) => p.payrollCredits6m.join(', '), width: 40 },
  { header: 'payroll_consecutive_months', type: 'Number (worked out)', rule: 'E04', value: (p) => p.payrollConsecutiveMonths },
  { header: 'aya_payroll_flag', type: 'Yes / No (worked out)', rule: 'E04', value: (p) => p.ayaPayrollFlag },
  { header: 'declared_monthly_salary', type: 'Number (MMK)', rule: 'E06, E14', value: (p) => p.declaredMonthlySalary },
  { header: 'employment_type', type: 'Text', rule: 'E07, E08', value: (p) => p.employmentType },
  { header: 'current_job_join_date', type: 'Date', rule: 'E07', value: (p) => day(p.currentJobJoinDate), width: 12 },
  { header: 'previous_job_start', type: 'Date', rule: 'E07', value: (p) => day(p.previousJobStart), width: 12 },
  { header: 'previous_job_end', type: 'Date', rule: 'E07', value: (p) => day(p.previousJobEnd), width: 12 },
  { header: 'contract_end_date', type: 'Date', rule: 'E08', value: (p) => day(p.contractEndDate), width: 12 },
  { header: 'company_name', type: 'Text', rule: 'Info only', value: (p) => p.companyName, width: 22 },
  { header: 'occupation_type', type: 'Text', rule: 'Info only', value: (p) => p.occupationType },
  { header: 'loan_tenor_months', type: 'Number', rule: 'E08, E09', value: (p) => p.loanTenorMonths },
  { header: 'requested_amount', type: 'Number (MMK)', rule: 'E14', value: (p) => p.requestedAmount },
  { header: 'existing_aya_loan', type: 'Yes / No', rule: 'E10', value: (p) => yesNo(p.existingAyaLoan) },
  { header: 'overdue_days', type: 'Number', rule: 'E10', value: (p) => p.overdueDays },
  { header: 'active_personal_loans', type: 'Number', rule: 'E10', value: (p) => p.activePersonalLoans },
  { header: 'existing_monthly_instalments', type: 'Number (MMK)', rule: 'E14', value: (p) => p.existingMonthlyInstalments },
  { header: 'hr_letter_date', type: 'Date', rule: 'E11', value: (p) => day(p.hrLetterDate), width: 12 },
  { header: 'documents_submitted', type: 'List of flags', rule: 'E12', value: (p) => p.documentsSubmitted.join(', '), width: 60 },
  { header: 'watchlist_flag', type: 'True / false', rule: 'E13', value: (p) => p.watchlistFlag },
  { header: 'group', type: 'Text', rule: 'Profile mix', value: (p) => p.group ?? null, width: 30 },
  { header: 'test_case', type: 'Text', rule: 'Test cases', value: (p) => p.testCase ?? null },
  { header: 'expected_result', type: 'ELIGIBLE / NOT_ELIGIBLE', rule: 'Expected', value: (p) => p.expectedResult ?? null, width: 14 },
  { header: 'expected_reject_codes', type: 'Codes in rule order', rule: 'Expected', value: (p) => (p.expectedRejectCodes ?? []).join(', ') || null },
  { header: 'expected_reduced_offer', type: 'Yes / No', rule: 'E14', value: (p) => yesNo(p.expectedReducedOffer) },
  { header: 'note', type: 'Text', rule: 'What the profile shows', value: (p) => p.note ?? null, width: 50 },
];

export interface SheetTable {
  name: string;
  columns: { header: string; width?: number; numFmt?: string }[];
  rows: (string | number | boolean | Date | null)[][];
}

/** Profiles on a "Test data" sheet (header row, then one row per profile), plus any extra sheets. */
export async function writeProfiles(profiles: EligibilityProfile[], extra: SheetTable[] = []): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Personal Loan LOS';
  const ws = wb.addWorksheet('Test data', { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }] });
  ws.columns = COLUMNS.map((c) => ({ header: c.header, key: c.header, width: c.width ?? Math.max(10, c.header.length + 2) }));
  for (const p of profiles) ws.addRow(COLUMNS.map((c) => c.value(p)));
  styleTable(ws, COLUMNS.length);
  COLUMNS.forEach((c, i) => {
    if (c.type === 'Date') ws.getColumn(i + 1).numFmt = 'yyyy-mm-dd';
    else if (c.type.startsWith('Number (MMK)')) ws.getColumn(i + 1).numFmt = '#,##0';
  });

  const spec = wb.addWorksheet('Field spec');
  spec.columns = [
    { header: 'Field', width: 30 },
    { header: 'Type', width: 40 },
    { header: 'Used by rule', width: 22 },
  ];
  COLUMNS.forEach((c) => spec.addRow([c.header, c.type, c.rule]));
  styleTable(spec, 3);

  for (const t of extra) {
    const s = wb.addWorksheet(t.name, { views: [{ state: 'frozen', ySplit: 1 }] });
    s.columns = t.columns.map((c) => ({ header: c.header, width: c.width ?? Math.max(10, c.header.length + 2) }));
    t.rows.forEach((r) => s.addRow(r));
    t.columns.forEach((c, i) => {
      if (c.numFmt) s.getColumn(i + 1).numFmt = c.numFmt;
    });
    styleTable(s, t.columns.length);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function styleTable(ws: ExcelJS.Worksheet, cols: number) {
  ws.eachRow((row) => {
    row.font = { name: 'Arial', size: 10 };
  });
  const head = ws.getRow(1);
  head.font = { name: 'Arial', size: 10, bold: true };
  for (let c = 1; c <= cols; c++) {
    head.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols } };
}
