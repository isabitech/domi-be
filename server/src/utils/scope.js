import { ForbiddenError } from './errors.js';

export const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const branchOf = (user) => user.branch?._id || user.branch;
export const isBranchView = (user) => user.role === 'BR';
export const can = (user, permission) => user.isAdmin || !!user.permissions?.includes(permission);
export const cents = (value) => Math.round(value * 100) / 100;

// Head Office sees every branch and may filter by one. Everyone else is locked to the branch they work in.
export const seesAllBranches = (user) => ['HO', 'admin'].includes(user.role);
export function branchScope(req) {
  if (seesAllBranches(req.user)) return req.query.branchId ? { branch: req.query.branchId } : {};
  if (!branchOf(req.user)) throw new ForbiddenError('No branch is assigned to this account');
  return { branch: branchOf(req.user) };
}
export const ownsRecord = (user, record) =>
  seesAllBranches(user) || (record.branch?._id || record.branch)?.toString() === branchOf(user)?.toString();
