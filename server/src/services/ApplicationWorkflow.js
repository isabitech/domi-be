import Branch from '../models/Branch.js';
import InAppNotificationService from './InAppNotificationService.js';
import { logAudit, AUDIT_ACTIONS } from '../utils/audit.js';
import { DuplicateError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const branchOf = (user) => user.branch?._id || user.branch;
export const isBranchView = (user) => user.role === 'BR';
export const can = (user, permission) => user.isAdmin || !!user.permissions?.includes(permission);
export const cents = (value) => Math.round(value * 100) / 100;
export const naira = (value) => `₦${value.toLocaleString('en-NG')}`;

/**
 * What loan applications and Ajo withdrawals have in common: branch separation, the version
 * check, history, audit, notifications, lists and status counts. A subclass defines:
 *   model, label, resource, link, statuses, sections, calculated, searchFields, listFields, people,
 *   actionsFor(application, user) and describe(application).
 */
class ApplicationWorkflow {
  // Branch users are locked to the branch they are working in; Head Office may filter by branch.
  static scope(req) {
    if (isBranchView(req.user)) {
      if (!branchOf(req.user)) throw new ForbiddenError('No branch is assigned to this account');
      return { branch: branchOf(req.user) };
    }
    return req.query.branchId ? { branch: req.query.branchId } : {};
  }

  // Applications can only be created from inside a branch.
  static submittingBranch(req) {
    if (!isBranchView(req.user)) throw new ForbiddenError('Open a branch first: applications are submitted by a branch');
    return this.scope(req).branch;
  }

  static async findAccessible(req) {
    const application = await this.model.findById(req.params.id).populate('branch', 'name code');
    if (!application) throw new NotFoundError(`${this.label} not found`);
    if (isBranchView(req.user) && application.branch?._id?.toString() !== branchOf(req.user)?.toString()) {
      throw new ForbiddenError(`Not allowed to access this ${this.label.toLowerCase()}`);
    }
    return application;
  }

  // Anyone who submitted or resubmitted the application counts as a submitter.
  static isSubmitter(application, user) {
    return application.history.some((entry) => ['submitted', 'resubmitted'].includes(entry.action) && entry.by?.toString() === user.id);
  }

  static refusal(_application, _user, _action) {
    return 'This action is not available to you for this application';
  }

  // Loads the application for a change, refusing it if the user may not act or was looking at an older copy.
  static async loadFor(req, action) {
    const application = await this.findAccessible(req);
    if (application.__v !== req.body.version) throw this.changedError();
    if (!this.actionsFor(application, req.user).includes(action)) {
      throw new ForbiddenError(this.refusal(application, req.user, action));
    }
    return application;
  }

  static changedError() {
    return new DuplicateError('This application was changed by someone else. Refresh to see the latest version, then try again');
  }

  // Copies the submitted form into the application and returns the list of differences.
  static applyForm(application, body) {
    const before = application.toObject();
    const changes = [];
    this.sections.forEach((section) => {
      Object.entries(body[section]).forEach(([key, value]) => {
        const from = before[section]?.[key] ?? null;
        const to = value ?? null;
        if (from === to) return;
        changes.push({ field: `${section}.${key}`, from, to });
        application.set(`${section}.${key}`, to);
      });
    });
    return changes;
  }

  static applyCalculation(application, calculation, changes) {
    Object.entries(calculation).forEach(([key, to]) => {
      if (application[key] !== to) changes.push({ field: key, from: application[key], to });
    });
    application.set(calculation);
  }

  // Adds the history entry and saves. Every change to an application goes through here.
  static async commit(application, req, action, { note, changes } = {}) {
    application.history.push({
      action,
      status: application.status,
      by: req.user.id,
      byName: req.user.name || req.user.username || req.user.email,
      at: new Date(),
      ...(note && { note }),
      ...(changes && { changes })
    });
    try {
      await application.save();
    } catch (error) {
      if (error.name === 'VersionError') throw this.changedError();
      throw error;
    }
    // The details stay in the application's own history; bank and ID data are not copied to the audit log.
    logAudit({
      user: req.user,
      action: action === 'submitted' ? AUDIT_ACTIONS.CREATE : AUDIT_ACTIONS.STATUS,
      resource: this.resource,
      resourceId: application._id.toString(),
      newDoc: { reference: application.reference, action, status: application.status },
      req,
      extra: { branchId: (application.branch?._id || application.branch).toString() }
    });
  }

  static async notify(application, req, { branchPermission, hoPermission, title, detail }) {
    await InAppNotificationService.send({
      branch: application.branch?._id || application.branch,
      branchPermission,
      hoPermission,
      actorId: req.user.id,
      title,
      message: `${application.reference} – ${this.describe(application)}${detail ? `. ${detail}` : ''}`,
      link: `${this.link}/${application._id}`
    });
  }

  static async present(application, req) {
    await application.populate([{ path: 'branch', select: 'name code' }, ...this.people.map((path) => ({ path, select: 'name' }))]);
    const { photos, __v, ...rest } = application.toObject();
    return {
      application: {
        ...rest,
        version: __v,
        actions: this.actionsFor(application, req.user),
        submittedByMe: this.isSubmitter(application, req.user)
      }
    };
  }

  static searchFilter(req) {
    if (!req.query.search) return {};
    const regex = new RegExp(escapeRegex(req.query.search), 'i');
    return { $or: this.searchFields.map((field) => ({ [field]: regex })) };
  }

  static async list(req) {
    const { page, limit, skip } = parsePagination(req.query);
    const query = { ...this.scope(req), ...this.searchFilter(req) };
    if (req.query.status) query.status = req.query.status;
    const [applications, total] = await Promise.all([
      this.model.find(query).select(this.listFields).populate('branch', 'name code').populate('submittedBy', 'name')
        .sort({ submittedAt: -1 }).skip(skip).limit(limit).lean(),
      this.model.countDocuments(query)
    ]);
    return { applications, total, pagination: buildPaginationMeta(total, page, limit) };
  }

  static async branchesInScope(req) {
    const { branch } = this.scope(req);
    return Branch.find(branch ? { _id: branch } : {}).select('name code').sort({ name: 1 }).lean();
  }

  // Number of applications in each status, overall and per branch.
  static async stats(req) {
    const branches = await this.branchesInScope(req);
    const counts = await this.model.aggregate([
      { $match: { branch: { $in: branches.map((b) => b._id) } } },
      { $group: { _id: { branch: '$branch', status: '$status' }, count: { $sum: 1 } } }
    ]);
    const empty = () => Object.fromEntries(this.statuses.map((status) => [status, 0]));
    const totals = empty();
    const byBranch = new Map(branches.map((b) => [b._id.toString(), empty()]));
    counts.forEach(({ _id, count }) => {
      byBranch.get(_id.branch.toString())[_id.status] = count;
      totals[_id.status] += count;
    });
    return {
      totals,
      branches: branches.map((b) => ({ branchId: b._id, branchName: b.name, branchCode: b.code, ...byBranch.get(b._id.toString()) }))
    };
  }

  static async getById(req) {
    return this.present(await this.findAccessible(req), req);
  }
}

export default ApplicationWorkflow;
