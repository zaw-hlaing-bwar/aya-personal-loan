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
