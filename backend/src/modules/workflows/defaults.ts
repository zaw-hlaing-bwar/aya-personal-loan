import type { WorkflowDefinition, WorkflowKey } from './workflow.schema.js';

/**
 * Starting workflows, loaded by the seed script. They reproduce the approval chain the
 * product used before workflows became editable. Changed through change requests only.
 */
export const DEFAULT_WORKFLOWS: Record<WorkflowKey, WorkflowDefinition> = {
  APPLICATION_APPROVAL: {
    key: 'APPLICATION_APPROVAL',
    name: 'Application approval',
    description: 'Step-by-step approval of a submitted application, chosen by the proposed limit.',
    routes: [
      {
        name: 'Up to 5,000,000',
        when: [{ fact: 'amount', operator: 'lte', value: 5_000_000 }],
        steps: [
          { name: 'Branch manager review', roles: ['BRANCH_MANAGER'], approvals: 1, canReduceLimit: true },
          { name: 'Credit analyst review', roles: ['CREDIT_ANALYST'], approvals: 1, canReduceLimit: true },
          { name: 'Credit manager approval', roles: ['CREDIT_MANAGER'], approvals: 1, canReduceLimit: true },
        ],
      },
      {
        name: 'Up to 15,000,000',
        when: [{ fact: 'amount', operator: 'lte', value: 15_000_000 }],
        steps: [
          { name: 'Branch manager review', roles: ['BRANCH_MANAGER'], approvals: 1, canReduceLimit: true },
          { name: 'Credit analyst review', roles: ['CREDIT_ANALYST'], approvals: 1, canReduceLimit: true },
          { name: 'Credit manager recommendation', roles: ['CREDIT_MANAGER'], approvals: 1, canReduceLimit: true },
          { name: 'Head of credit approval', roles: ['CREDIT_HEAD'], approvals: 1, canReduceLimit: true },
        ],
      },
      {
        name: 'Above 15,000,000',
        when: [],
        steps: [
          { name: 'Branch manager review', roles: ['BRANCH_MANAGER'], approvals: 1, canReduceLimit: true },
          { name: 'Credit analyst review', roles: ['CREDIT_ANALYST'], approvals: 1, canReduceLimit: true },
          { name: 'Credit manager recommendation', roles: ['CREDIT_MANAGER'], approvals: 1, canReduceLimit: true },
          { name: 'Head of credit recommendation', roles: ['CREDIT_HEAD'], approvals: 1, canReduceLimit: true },
          { name: 'Credit committee approval', roles: ['CREDIT_COMMITTEE'], approvals: 1, canReduceLimit: true },
        ],
      },
    ],
  },
  DOCUMENT_VERIFICATION: {
    key: 'DOCUMENT_VERIFICATION',
    name: 'Document verification',
    description: 'Who checks each uploaded document. The uploader and the application maker never verify.',
    routes: [
      {
        name: 'All documents',
        when: [],
        steps: [{ name: 'Verify document', roles: ['BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD'], approvals: 1 }],
      },
    ],
  },
  LIMIT_ACTION: {
    key: 'LIMIT_ACTION',
    name: 'Limit actions',
    description: 'Changes to a live credit limit, requested by hand or proposed from a periodic review.',
    routes: [
      {
        name: 'Manual freeze (protective, applies at once)',
        when: [{ fact: 'origin', operator: 'eq', value: 'MANUAL' }, { fact: 'action', operator: 'eq', value: 'FREEZE' }],
        makerRoles: ['CREDIT_MANAGER', 'CREDIT_HEAD'],
        steps: [],
      },
      {
        name: 'Manual unfreeze or cancel',
        when: [{ fact: 'origin', operator: 'eq', value: 'MANUAL' }],
        makerRoles: ['CREDIT_MANAGER', 'CREDIT_HEAD'],
        steps: [{ name: 'Second approval', roles: ['CREDIT_MANAGER', 'CREDIT_HEAD'], approvals: 1 }],
      },
      {
        name: 'Review: increase above 15,000,000',
        when: [{ fact: 'action', operator: 'eq', value: 'INCREASE' }, { fact: 'newAmount', operator: 'gt', value: 15_000_000 }],
        makerRoles: ['CREDIT_ANALYST'],
        steps: [{ name: 'Credit committee approval', roles: ['CREDIT_COMMITTEE'], approvals: 1 }],
      },
      {
        name: 'Review: increase above 5,000,000',
        when: [{ fact: 'action', operator: 'eq', value: 'INCREASE' }, { fact: 'newAmount', operator: 'gt', value: 5_000_000 }],
        makerRoles: ['CREDIT_ANALYST'],
        steps: [{ name: 'Head of credit approval', roles: ['CREDIT_HEAD'], approvals: 1 }],
      },
      {
        name: 'Review decision',
        when: [],
        makerRoles: ['CREDIT_ANALYST'],
        steps: [{ name: 'Checker approval', roles: ['CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE'], approvals: 1 }],
      },
    ],
  },
};
