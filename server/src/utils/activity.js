import Branch from '../models/Branch.js';
import { logAudit, AUDIT_ACTIONS } from './audit.js';

const RESOURCES = {
  loans: 'loan application',
  'ajo-withdrawals': 'Ajo withdrawal',
  clients: 'loan client',
  'ajo-clients': 'Ajo client',
  'reg-clients': 'Reg client',
  'recycle-bin': 'Recycle Bin record',
  branches: 'branch',
  users: 'user account',
  staff: 'staff record',
  investors: 'investor record',
  settings: 'settings',
  cashbook: 'cashbook entry',
  operations: 'daily operations',
  registers: 'register',
  'bank-statements': 'bank statement',
  prediction: 'prediction',
  'amount-need-tomorrow': 'amount needed for tomorrow',
  'disbursement-roll': 'disbursement roll entry',
  efcc: 'EFCC report',
  'senate-planning': 'Senate Planning report',
  'biye-reports': 'Abiye report',
  reports: 'report',
  auth: 'user account'
};
const ACTIONS = {
  approve: 'Approved', reject: 'Rejected', resubmit: 'Corrected and resubmitted', disburse: 'Confirmed the disbursement of',
  complete: 'Confirmed the payment of', restore: 'Restored', move: 'Moved to Reg Clients:', return: 'Returned to Loan Clients:',
  submit: 'Submitted', 'reset-password': 'Reset the password of'
};
const METHODS = { POST: 'Added', PUT: 'Updated', PATCH: 'Updated', DELETE: 'Deleted' };
// Personal account actions, not operations.
const IGNORED = /\/(notifications|auth\/(login|logout|refresh|forgot|reset|change|update-?password|me|profile))/i;

export function describeOperation(method, url) {
  const [resource, ...rest] = url.split('?')[0].replace(/^\/api\/v\d+\//, '').split('/').filter(Boolean);
  if (resource === 'recycle-bin' && method === 'DELETE') return 'Permanently deleted Recycle Bin record';
  const verb = ACTIONS[rest.at(-1)] || METHODS[method];
  return `${verb} ${RESOURCES[resource] || resource}`;
}

/**
 * Accountability of Head Office: every change made by a Head Office account is logged with the
 * officer, the branch, the operation, the date and the time. Services may set
 * req.activity = { branchId, detail } to name the branch and the record.
 */
export function trackHeadOffice(req, res) {
  const { user } = req;
  if (req.activityTracked || !METHODS[req.method] || !['HO', 'admin'].includes(user.accountRole) || IGNORED.test(req.originalUrl)) return;
  req.activityTracked = true;
  res.on('finish', async () => {
    if (res.statusCode >= 400) return;
    try {
      const workspace = user.inBranchWorkspace ? user.branch : null;
      const branchId = (workspace?._id || req.activity?.branchId || req.body?.branchId)?.toString();
      const branch = workspace || (branchId && await Branch.findById(branchId).select('name').lean());
      await logAudit({
        user,
        action: AUDIT_ACTIONS.HO_OPERATION,
        resource: req.originalUrl.split('?')[0],
        req,
        extra: {
          userName: user.name || user.email,
          branchId,
          branchName: branch?.name,
          operation: describeOperation(req.method, req.originalUrl),
          detail: req.activity?.detail || req.body?.clientName || req.body?.name,
          insideBranch: !!workspace
        }
      });
    } catch {
      // Logging must never affect the operation itself.
    }
  });
}
