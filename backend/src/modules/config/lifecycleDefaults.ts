/**
 * Default periodic-review and renewal settings. Configurations saved before these
 * sections existed get these values when read. Placeholders for the Risk team.
 */
export const defaultReviewParams = {
  enabled: true,
  /** Review each live limit at least this often. */
  frequencyDays: 30,
  /** Apply FREEZE rule failures immediately (protective; a human then decides). */
  autoFreeze: true,
  /** Recommend a decrease when the recalculated limit is this much below the current one. */
  decreaseTolerancePct: 10,
  /** Recommend an increase when the recalculated limit is at least this much above the current one. */
  increaseThresholdPct: 20,
  /** Largest single increase, as % of the current limit. */
  maxIncreasePct: 50,
  minMonthsBeforeIncrease: 6,
  increaseEligibleGrades: ['A', 'B'] as ('A' | 'B' | 'C' | 'D' | 'E')[],
  rules: [
    { code: 'REV_NEGATIVE_LIST', description: 'Customer not on internal negative list', fact: 'screening.negativeListHit', operator: 'eq' as const, value: false, severity: 'FREEZE' as const, enabled: true },
    { code: 'REV_SANCTIONS', description: 'No sanctions / watchlist match', fact: 'screening.sanctionsHit', operator: 'eq' as const, value: false, severity: 'FREEZE' as const, enabled: true },
    { code: 'REV_WRITE_OFF', description: 'No written-off facility at the bank', fact: 'cbs.hasWrittenOff', operator: 'eq' as const, value: false, severity: 'FREEZE' as const, segments: ['PAYROLL', 'ETB'] as ('PAYROLL' | 'ETB' | 'NTB')[], enabled: true },
    { code: 'REV_DPD_30', description: 'Not more than 30 days overdue at the bank', fact: 'cbs.currentDpd', operator: 'lte' as const, value: 30, severity: 'FREEZE' as const, segments: ['PAYROLL', 'ETB'] as ('PAYROLL' | 'ETB' | 'NTB')[], enabled: true },
    { code: 'REV_SALARY_STOPPED', description: 'Salary received within the last 3 months', fact: 'cbs.monthsSinceLastSalary', operator: 'lte' as const, value: 2, severity: 'FREEZE' as const, segments: ['PAYROLL'] as ('PAYROLL' | 'ETB' | 'NTB')[], enabled: true },
    { code: 'REV_DPD_ANY', description: 'Nothing overdue at the bank', fact: 'cbs.currentDpd', operator: 'lte' as const, value: 0, severity: 'REVIEW' as const, segments: ['PAYROLL', 'ETB'] as ('PAYROLL' | 'ETB' | 'NTB')[], enabled: true },
    { code: 'REV_SALARY_LATE', description: 'Salary received last month or the month before', fact: 'cbs.monthsSinceLastSalary', operator: 'lte' as const, value: 1, severity: 'REVIEW' as const, segments: ['PAYROLL'] as ('PAYROLL' | 'ETB' | 'NTB')[], enabled: true },
    { code: 'REV_INCOME_DROP', description: 'Assessed income at least 70% of income at approval', fact: 'review.incomeChangeRatio', operator: 'gte' as const, value: 0.7, severity: 'REVIEW' as const, enabled: true },
    { code: 'REV_GRADE_DROP', description: 'Risk grade at most one step worse than at approval', fact: 'review.gradeDrop', operator: 'lte' as const, value: 1, severity: 'REVIEW' as const, enabled: true },
    { code: 'REV_GUARANTOR', description: 'At least one guarantor still eligible', fact: 'guarantor.eligibleCount', operator: 'gte' as const, value: 1, severity: 'REVIEW' as const, enabled: true },
  ],
};

export const defaultRenewalParams = {
  /** Renewal can start this many days before the limit expires. */
  windowDays: 60,
  /** Copy the previous application's documents into the renewal (they must be verified again). */
  copyDocuments: true,
};
