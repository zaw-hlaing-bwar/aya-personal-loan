export const ROLES = [
  'ADMIN',
  'BRANCH_OFFICER',
  'BRANCH_MANAGER',
  'CREDIT_ANALYST',
  'CREDIT_MANAGER',
  'CREDIT_HEAD',
  'CREDIT_COMMITTEE',
  'RISK_ADMIN',
] as const;
export type Role = (typeof ROLES)[number];

/** Roles that can create and edit applications (makers). */
export const MAKER_ROLES: Role[] = ['BRANCH_OFFICER'];
/** Roles that can verify documents (checkers). */
export const DOC_VERIFIER_ROLES: Role[] = ['BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD'];
/** Roles that can propose configuration changes. */
export const CONFIG_MAKER_ROLES: Role[] = ['RISK_ADMIN'];
/** Roles that can approve configuration changes (must differ from the maker). */
export const CONFIG_CHECKER_ROLES: Role[] = ['RISK_ADMIN', 'CREDIT_HEAD'];
/** Roles that can freeze/unfreeze/cancel active credit limits. */
export const LIMIT_ADMIN_ROLES: Role[] = ['CREDIT_MANAGER', 'CREDIT_HEAD'];
/** Can run a review on demand. */
export const REVIEW_RUNNER_ROLES: Role[] = ['CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD'];
/** Proposes the action for a review (maker). */
export const REVIEW_MAKER_ROLES: Role[] = ['CREDIT_ANALYST'];
/** Approves the proposed action (checker). Increases also need the final role of the new amount's approval tier. */
export const REVIEW_CHECKER_ROLES: Role[] = ['CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE'];
