import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../models/User.js';
import RevokedToken from '../models/RevokedToken.js';
import Branch from '../models/Branch.js';
import { AuthError, ForbiddenError } from '../utils/errors.js';
import { trackHeadOffice } from '../utils/activity.js';
import { resolvePermissions } from '../utils/permissions.js';

const branchDenied = () => new ForbiddenError('You do not have access to this branch', {
  details: { reason: 'BRANCH_ACCESS' }
});

/**
 * Build req.user from the account and the branch selected in the UI (X-Branch-Id header).
 * - Branch Users: the selected branch must be one of their assigned branches.
 * - HO Users / Admin: selecting a branch opens it as a workspace. `role` becomes 'BR' for that
 *   request so every branch rule applies to that branch only; `accountRole` keeps the real role.
 * A plain object is used so that nothing here can be saved to the account by accident.
 */
export async function buildRequestUser(account, selectedBranchId) {
  const accountRole = account.role;
  const assigned = (account.branches || []).filter(Boolean);
  if (account.branch && !assigned.some((b) => b._id.equals(account.branch._id))) {
    assigned.unshift(account.branch);
  }

  let role = accountRole;
  let branch = account.branch || assigned[0];
  let inBranchWorkspace = false;

  if (selectedBranchId) {
    if (!/^[0-9a-fA-F]{24}$/.test(selectedBranchId)) throw branchDenied();
    if (accountRole === 'HO' || accountRole === 'admin') {
      branch = await Branch.findById(selectedBranchId);
      if (!branch) throw branchDenied();
      role = 'BR';
      inBranchWorkspace = true;
    } else {
      branch = assigned.find((b) => b._id.toString() === selectedBranchId);
      if (!branch) throw branchDenied();
    }
  }

  const { password, resetPasswordToken, resetPasswordExpire, ...plain } = account.toObject();
  return {
    ...plain,
    id: account._id.toString(),
    role,
    accountRole,
    isAdmin: accountRole === 'admin',
    branch,
    branches: accountRole === 'BR' ? assigned : [],
    inBranchWorkspace,
    permissions: resolvePermissions(accountRole, account.permissions)
  };
}

// Protect routes
export const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return next(new AuthError('Not authorized: missing token'));
  }

  try {
    // Verify token signature and expiration
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Check blacklist (store hash for safety)
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const revoked = await RevokedToken.findOne({ tokenHash });
    if (revoked) return next(new AuthError('Not authorized: token revoked'));

    // Attach raw token for logout use
    req.token = token;

    const account = await User.findById(decoded.id).populate('branch').populate('branches');
    if (!account || !account.isActive) {
      return next(new AuthError('User not found or inactive'));
    }

    req.user = await buildRequestUser(account, req.headers['x-branch-id']);
    trackHeadOffice(req, res);

    next();
  } catch (error) {
    if (error instanceof ForbiddenError) return next(error);
    return next(new AuthError('Not authorized: invalid or expired token'));
  }
};

// Grant access to specific roles
export const authorize = (...roles) => {
  return (req, _res, next) => {
    if (req.user?.isAdmin) return next();
    if (!roles.includes(req.user.role)) {
      return next(new ForbiddenError(`Role ${req.user.role} not authorized for this route`));
    }
    next();
  };
};

// HO only access
export const authorizeHO = (req, _res, next) => {
  if (req.user?.isAdmin) return next();
  if ((req.user.accountRole || req.user.role) !== 'HO') {
    return next(new ForbiddenError('Access denied: Head Office users only'));
  }
  next();
};

// Head Office Admin only access
export const authorizeAdmin = (req, _res, next) => {
  if (req.user?.isAdmin) return next();
  return next(new ForbiddenError('Access denied: Head Office Admin only'));
};

// BR only access
export const authorizeBR = (req, _res, next) => {
  if (req.user?.isAdmin) return next();
  if (req.user.role !== 'BR') {
    return next(new ForbiddenError('Access denied: Branch users only'));
  }
  next();
};