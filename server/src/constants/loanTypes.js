// The five loan products. Used by client records and loan applications.
export const LOAN_TYPES = Object.freeze(['daily', 'market', 'business', 'emergency', 'investment_backup']);
export const GENDERS = Object.freeze(['male', 'female']);
export const MARITAL_STATUSES = Object.freeze(['single', 'married', 'divorced', 'separated', 'widowed']);
export const ID_TYPES = Object.freeze(['nin', 'voters_card', 'drivers_licence', 'passport', 'other']);

// awaiting_branch: waiting for the first (Branch Manager) approval.
// pending: with Head Office. approved: not yet paid out. successful: disbursement confirmed.
export const LOAN_STATUSES = Object.freeze(['awaiting_branch', 'pending', 'approved', 'rejected', 'successful']);
