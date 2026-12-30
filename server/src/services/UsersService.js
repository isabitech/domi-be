import User from '../models/User.js';
import { logAudit, AUDIT_ACTIONS } from '../utils/audit.js';
import Branch from '../models/Branch.js';
import { assignableKeys } from '../utils/permissions.js';
import { DuplicateError, NotFoundError, ForbiddenError, ValidationError } from '../utils/errors.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';


class UsersService {
  static sanitizeUser(userDoc) {
    if (!userDoc) return null;
    const plain = userDoc.toObject ? userDoc.toObject() : { ...userDoc };
    delete plain.password;
    delete plain.resetPasswordToken;
    delete plain.resetPasswordExpire;
    return plain;
  }

  // Validated branch list for a Branch User. Accepts branchIds[] or the older single branchId.
  static async resolveBranches(payload) {
    const ids = [...new Set((payload.branchIds?.length ? payload.branchIds : [payload.branchId]).filter(Boolean).map(String))];
    if (!ids.length) throw new ValidationError('Assign at least one branch to a Branch User');
    const found = await Branch.countDocuments({ _id: { $in: ids } });
    if (found !== ids.length) throw new ValidationError('One or more selected branches do not exist');
    return ids;
  }

  static checkPermissions(role, permissions) {
    if (role === 'admin' || permissions === undefined || permissions === null) return undefined;
    const allowed = assignableKeys(role);
    const invalid = permissions.filter((key) => !allowed.includes(key));
    if (invalid.length) {
      throw new ValidationError(`Permissions not allowed for this type of user: ${invalid.join(', ')}`);
    }
    return [...new Set(permissions)];
  }

  // The system must always keep one active Head Office Admin.
  static async ensureAnotherAdmin(user) {
    const others = await User.countDocuments({ _id: { $ne: user._id }, role: 'admin', isActive: true });
    if (!others) throw new ValidationError('This is the only active Head Office Admin and cannot be removed or restricted');
  }

  static async ensureUniqueIdentifiers(email, username, excludeId) {
    const checks = [];
    if (email) checks.push({ email: email.toLowerCase() });
    if (username) checks.push({ username });
    if (!checks.length) return;
    const query = { $or: checks };
    if (excludeId) query._id = { $ne: excludeId };
    const exists = await User.findOne(query);
    if (exists) throw new DuplicateError('User with this email or username already exists');
  }

  static async listUsers(query, actor) {
    const { page, limit, skip } = parsePagination(query);
    const filters = {};
    if (query.role) filters.role = query.role;
    if (query.status) filters.isActive = query.status === 'active';
    if (actor?.role === 'HO' && !actor?.isAdmin) {
      if (query.role === 'admin') {
        throw new ForbiddenError('HO users cannot view admin accounts');
      }
      if (!filters.role) {
        filters.role = { $ne: 'admin' };
      } else if (typeof filters.role === 'object') {
        filters.role = { ...filters.role, $ne: 'admin' };
      }
    }

    const [users, total] = await Promise.all([
      User.find(filters)
        .select('-password -resetPasswordToken -resetPasswordExpire')
        .populate('branch', 'name code')
        .populate('branches', 'name code')
        .skip(skip)
        .limit(limit)
        .sort({ createdAt: -1 })
        .lean(),
      User.countDocuments(filters)
    ]);

    return {
      users,
      pagination: buildPaginationMeta(total, page, limit)
    };
  }

  static async createUser(payload, actor, reqMeta) {
    const name = payload.name?.trim();
    const username = payload.username?.trim();
    const email = payload.email?.toLowerCase();

    await UsersService.ensureUniqueIdentifiers(email, username);

    const branches = payload.role === 'BR' ? await UsersService.resolveBranches(payload) : undefined;
    const permissions = UsersService.checkPermissions(payload.role, payload.permissions);

    const user = await User.create({
      name,
      username,
      email,
      password: payload.password,
      role: payload.role,
      branch: branches?.[0],
      branches,
      permissions
    });
    await user.populate([{ path: 'branch', select: 'name code' }, { path: 'branches', select: 'name code' }]);

    const sanitized = UsersService.sanitizeUser(user);
    logAudit({
      user: actor,
      action: AUDIT_ACTIONS.CREATE,
      resource: 'user',
      resourceId: user._id.toString(),
      oldDoc: null,
      newDoc: sanitized,
      req: reqMeta,
      extra: { branchId: sanitized.branch?.toString?.(), role: sanitized.role }
    });
    return sanitized;
  }


  static async updateUser(id, payload, actor, reqMeta) {
    const user = await User.findById(id);
    if (!user) throw new NotFoundError('User not found');

    const oldSnapshot = user.toObject();
    let message = 'User updated';

    // Ensure unique email/username
    await UsersService.ensureUniqueIdentifiers(payload.email, payload.username, id);

    // Update standard fields
    const fieldsToUpdate = {};
    if (payload.name) fieldsToUpdate.name = payload.name.trim();
    if (payload.username) fieldsToUpdate.username = payload.username.trim();
    if (payload.email) fieldsToUpdate.email = payload.email.toLowerCase();

    const role = payload.role || user.role;
    const losesAdmin = user.role === 'admin' && user.isActive &&
      (role !== 'admin' || (payload.status && payload.status !== 'active'));
    if (losesAdmin) await UsersService.ensureAnotherAdmin(user);
    fieldsToUpdate.role = role;

    if (role !== 'BR') {
      fieldsToUpdate.branch = undefined;
      fieldsToUpdate.branches = undefined;
    } else if (payload.branchIds?.length || payload.branchId || role !== user.role) {
      const branches = await UsersService.resolveBranches(payload);
      const current = user.branch?.toString();
      fieldsToUpdate.branches = branches;
      fieldsToUpdate.branch = branches.includes(current) ? current : branches[0];
    }

    if (payload.permissions !== undefined) {
      fieldsToUpdate.permissions = UsersService.checkPermissions(role, payload.permissions);
    } else if (role !== user.role) {
      fieldsToUpdate.permissions = undefined; // responsibilities of the old role no longer apply
    }
    if (payload.status) {
      fieldsToUpdate.isActive = payload.status === 'active';
      fieldsToUpdate.status = payload.status;
    }

    // If password is present, update directly and use save() to trigger hashing
    if (payload.password) {
      user.password = payload.password;
      message = 'User updated and password changed';
    }

    // Apply other updates
    Object.assign(user, fieldsToUpdate);

    // Save user (pre-save hook will hash password if it changed)
    const statusChanged = user.isModified('isActive');
    await user.save();
    if (reqMeta) reqMeta.activity = { detail: `${user.name}${statusChanged ? (user.isActive ? ' (activated)' : ' (deactivated)') : ''}` };

    // Populate branch info
    await user.populate([{ path: 'branch', select: 'name code' }, { path: 'branches', select: 'name code' }]);

    // Sanitize before returning
    const sanitized = UsersService.sanitizeUser(user);
    sanitized.message = message;

    // Log audit
    logAudit({
      user: actor,
      action: AUDIT_ACTIONS.UPDATE,
      resource: 'user',
      resourceId: user._id.toString(),
      oldDoc: oldSnapshot,
      newDoc: sanitized,
      req: reqMeta,
      extra: { branchId: sanitized.branch?.toString?.(), role: sanitized.role }
    });

    return sanitized;
  }
  static async deleteUser(id, actor, reqMeta) {
    const user = await User.findById(id);
    if (!user) throw new NotFoundError('User not found');
    const oldSnapshot = user.toObject();
    if (user.role === 'admin' && user.isActive) await UsersService.ensureAnotherAdmin(user);
    await User.findByIdAndDelete(id);
    if (reqMeta) reqMeta.activity = { detail: user.name };
    logAudit({
      user: actor,
      action: AUDIT_ACTIONS.DELETE,
      resource: 'user',
      resourceId: user._id.toString(),
      oldDoc: oldSnapshot,
      newDoc: null,
      req: reqMeta,
      extra: { branchId: oldSnapshot.branch?.toString?.(), role: oldSnapshot.role }
    });
  }

  static async resetPassword(id, newPassword, actor, reqMeta) {
    const user = await User.findById(id);
    if (!user) throw new NotFoundError('User not found');
    const oldSnapshot = user.toObject();
    user.password = newPassword;
    await user.save();
    if (reqMeta) reqMeta.activity = { detail: user.name };
    logAudit({
      user: actor,
      action: AUDIT_ACTIONS.UPDATE,
      resource: 'user_password',
      resourceId: user._id.toString(),
      oldDoc: { id: user._id.toString() },
      newDoc: { id: user._id.toString() },
      req: reqMeta,
      extra: { branchId: oldSnapshot.branch?.toString?.(), role: oldSnapshot.role }
    });
    return this.sanitizeUser(user);
  }
  static async getUserById(id) {
    const user = await User.findById(id).select('-password -resetPasswordToken -resetPasswordExpire').populate('branch', 'name code').populate('branches', 'name code').lean();
    if (!user) throw new NotFoundError('User not found');
    return user;
  }
}

export default UsersService;
