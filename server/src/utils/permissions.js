import { ForbiddenError } from '../utils/errors.js';
// Role permissions with inheritance: employee < BR < HO < admin.
// - "view" permissions always come with the role.
// - "action" permissions are the responsibilities in PERMISSION_CATALOG. The HO Admin can
//   switch them on or off for each user (User.permissions). Users without an explicit list
//   get every responsibility of their role, except the opt-in ones.
const roleHierarchy = ['employee', 'BR', 'HO'];

const viewPermissions = {
  employee: [
    'cashbook:view',
    'reports:view',
    'registers:view',
    'bankstatements:view',
    'prediction:view',
    'disbursement:view'
  ],
  BR: [
    'dashboard:branch',
    'operations:daily:view',
    'operations:history:view'
  ],
  HO: [
    'dashboard:ho',
    'metrics:view'
  ]
};

// scope 'BR': can be assigned to Branch Users and Head Office Users.
// scope 'HO': can be assigned to Head Office Users only.
// optIn: never given by default; the Admin has to tick it.
export const PERMISSION_CATALOG = Object.freeze([
  { key: 'operations:daily:modify', scope: 'BR', label: 'Enter and submit daily operations', grants: ['operations:daily:modify'] },
  { key: 'cashbook:create', scope: 'BR', label: 'Create and edit cashbook entries', grants: ['cashbook:create'] },
  { key: 'prediction:modify', scope: 'BR', label: 'Enter predictions', grants: ['prediction:modify'] },
  { key: 'branch-reports:submit', scope: 'BR', label: 'Submit branch reports (EFCC, Abiye, Senate Planning, Amount Needed)', grants: ['branch-reports:submit'] },
  { key: 'clients:manage', scope: 'BR', label: 'Add, edit and delete clients', grants: ['clients:manage'] },
  { key: 'ajo-clients:manage', scope: 'BR', label: 'Register, edit and delete Ajo clients', grants: ['ajo-clients:manage'] },
  { key: 'loans:view', scope: 'BR', label: 'View loan applications and the Disbursement Roll', grants: ['loans:view'] },
  { key: 'loans:submit', scope: 'BR', label: 'Submit, correct and resubmit loan applications', grants: ['loans:submit', 'loans:view'] },
  { key: 'loans:branch-approve', scope: 'BR', label: 'Give the first (Branch Manager) approval of loans', grants: ['loans:branch-approve', 'loans:view'] },
  { key: 'ajo-withdrawals:view', scope: 'BR', label: 'View Ajo withdrawals', grants: ['ajo-withdrawals:view'] },
  { key: 'ajo-withdrawals:submit', scope: 'BR', label: 'Submit, correct and resubmit Ajo withdrawals', grants: ['ajo-withdrawals:submit', 'ajo-withdrawals:view'] },
  { key: 'ajo-withdrawals:branch-approve', scope: 'BR', label: 'Give the first (Branch Manager) approval of Ajo withdrawals', grants: ['ajo-withdrawals:branch-approve', 'ajo-withdrawals:view'] },
  { key: 'reg-clients:manage', scope: 'BR', label: 'Move clients to Reg Clients, and edit or delete them', grants: ['reg-clients:manage'] },
  { key: 'recycle-bin:restore', scope: 'BR', label: 'Restore records from the Recycle Bin', grants: ['recycle-bin:restore'] },
  { key: 'ho-operations:modify', scope: 'HO', label: 'Edit Head Office figures (previous balances, T.B.O, registers)', grants: ['ho-operations:modify', 'registers:modify', 'bankstatements:modify', 'disbursement:modify'] },
  { key: 'reports:consolidated', scope: 'HO', label: 'View consolidated reports and export', grants: ['reports:consolidated', 'reports:export'] },
  { key: 'cashbook:approve', scope: 'HO', label: 'Approve cashbook entries', grants: ['cashbook:approve'] },
  { key: 'branches:manage', scope: 'HO', label: 'Edit, activate and deactivate branches', grants: ['branch:update', 'branch:toggle'] },
  { key: 'staff:manage', scope: 'HO', label: 'Access Staff Information', grants: ['staff:manage'] },
  { key: 'audit:view', scope: 'HO', label: 'View audit logs', grants: ['audit:view'] },
  { key: 'settings:manage', scope: 'HO', label: 'Manage system settings', grants: ['settings:manage'] },
  { key: 'loans:review', scope: 'HO', optIn: true, label: 'Edit loan applications and give the final approval or rejection', grants: ['loans:review', 'loans:view'] },
  { key: 'loans:disburse', scope: 'HO', optIn: true, label: 'Confirm loan disbursements', grants: ['loans:disburse', 'loans:view'] },
  { key: 'ajo-withdrawals:review', scope: 'HO', optIn: true, label: 'Edit, approve and reject Ajo withdrawals', grants: ['ajo-withdrawals:review', 'ajo-withdrawals:view'] },
  { key: 'ajo-withdrawals:complete', scope: 'HO', optIn: true, label: 'Confirm that Ajo withdrawals were paid', grants: ['ajo-withdrawals:complete', 'ajo-withdrawals:view'] },
  { key: 'recycle-bin:purge', scope: 'HO', optIn: true, label: 'Permanently delete records from the Recycle Bin', grants: ['recycle-bin:purge'] }
]);

// Never assignable: only the Head Office Admin has these.
const ADMIN_ONLY = ['users:manage', 'investors:manage', 'branch:create', 'branch:delete'];

export const PERMISSION_KEYS = PERMISSION_CATALOG.map((p) => p.key);

export function assignableKeys(role) {
  if (role === 'HO') return PERMISSION_KEYS;
  if (role === 'BR') return PERMISSION_CATALOG.filter((p) => p.scope === 'BR').map((p) => p.key);
  return [];
}

function expand(keys) {
  return PERMISSION_CATALOG.filter((p) => keys.includes(p.key)).flatMap((p) => p.grants);
}

const allPermissions = () => [
  ...Object.values(viewPermissions).flat(),
  ...expand(PERMISSION_KEYS),
  ...ADMIN_ONLY
];

// Effective permissions of an account. `assigned` is User.permissions (undefined = role defaults).
export function resolvePermissions(role, assigned) {
  if (role === 'admin') return [...new Set(allPermissions())];
  const level = roleHierarchy.indexOf(role);
  if (level === -1) return [];
  const views = roleHierarchy.slice(0, level + 1).flatMap((r) => viewPermissions[r]);
  if (role === 'employee') return [...views, 'cashbook:create'];
  const allowed = assignableKeys(role);
  const optIn = PERMISSION_CATALOG.filter((p) => p.optIn).map((p) => p.key);
  const keys = Array.isArray(assigned)
    ? assigned.filter((k) => allowed.includes(k))
    : allowed.filter((k) => !optIn.includes(k));
  return [...new Set([...views, ...expand(keys)])];
}

export function listPermissions(role) {
  return resolvePermissions(role);
}

export function hasPermission(role, permission) {
  return resolvePermissions(role).includes(permission);
}

export function requirePermission(permission) {
  return (req, _res, next) => {
    if (req.user?.isAdmin) return next();
    if (!req.user?.role) {
      return next(new ForbiddenError('Role not found'));
    }
    const permissions = req.user.permissions || resolvePermissions(req.user.role);
    if (!permissions.includes(permission)) {
      return next(new ForbiddenError(`Missing permission: ${permission}`));
    }
    next();
  };
}

export default { hasPermission, listPermissions, requirePermission, resolvePermissions, PERMISSION_CATALOG };
