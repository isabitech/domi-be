import Branch from '../models/Branch.js';
import InAppNotificationService from './InAppNotificationService.js';
import { logAudit, logExport, AUDIT_ACTIONS } from '../utils/audit.js';
import { DuplicateError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { branchOf, branchScope, can, escapeRegex, isBranchView } from '../utils/scope.js';

export const naira = (value) => `₦${value.toLocaleString('en-NG')}`;

/**
 * What loan applications and Ajo withdrawals have in common: branch separation, the version
 * check, approvals, history, audit, notifications, lists, downloads and status counts.
 * A subclass defines: model, label, resource, link, statuses, sections, searchFields, listFields,
 *   people, describe(application), permissions { view, submit, branchApprove, review, finish }
 *   and finishAction (what happens after the final approval).
 *
 * Approval: a submitted application is `pending` with the Branch Manager and Head Office at the
 * same time. The Branch Manager's approval is recorded but never holds Head Office up: a final
 * approval given without it also counts as the first approval, made on the manager's behalf.
 */
class ApplicationWorkflow {
  static scope(req) {
    return branchScope(req);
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

  // Nobody may approve what they submitted, at either stage. Only the Head Office Admin may do both.
  static needsAnotherApprover(application, user) {
    const awaitsThem = application.status === 'pending' && !(isBranchView(user) && application.branchApprovedAt);
    return awaitsThem && !user.isAdmin && this.isSubmitter(application, user);
  }

  static refusal(application, user, action) {
    if (action === 'approve' && this.needsAnotherApprover(application, user)) {
      return 'You submitted this application, so another authorised user must approve it';
    }
    return 'This action is not available to you for this application';
  }

  // The single definition of who may do what, and when. The screens show buttons from this list.
  static actionsFor(application, user) {
    const { status } = application;
    const { submit, branchApprove, review, finish } = this.permissions;
    const own = this.needsAnotherApprover(application, user);
    if (isBranchView(user)) {
      if (status === 'rejected' && can(user, submit)) return ['edit', 'resubmit'];
      return status === 'pending' && !application.branchApprovedAt && !own && can(user, branchApprove) ? ['approve', 'reject'] : [];
    }
    if (status === 'pending' && can(user, review)) return own ? ['edit', 'reject'] : ['edit', 'approve', 'reject'];
    if (status === 'rejected' && can(user, review)) return ['edit'];
    return status === 'approved' && can(user, finish) ? [this.finishAction] : [];
  }

  // Submitted or resubmitted: the Branch Manager and Head Office are told at the same moment.
  static async notifySubmitted(application, req, title) {
    await this.notify(application, req, {
      branchPermission: this.permissions.branchApprove, hoPermission: this.permissions.review, title
    });
  }

  // A corrected application goes through the approvals again.
  static async resubmit(req) {
    const application = await this.loadFor(req, 'resubmit');
    ['branchApprovedBy', 'branchApprovedAt', 'branchApprovedOnBehalf', 'rejectedBy', 'rejectedAt', 'rejectedStage', 'rejectionReason']
      .forEach((key) => { application[key] = undefined; });
    application.set({ status: 'pending', submittedBy: req.user.id, submittedAt: new Date() });
    await this.commit(application, req, 'resubmitted');
    await this.notifySubmitted(application, req, `${this.label} corrected and resubmitted`);
    return this.present(application, req);
  }

  static async approve(req) {
    const application = await this.loadFor(req, 'approve');
    const { user } = req;
    const now = new Date();
    const { view, review, finish } = this.permissions;
    const firstApproval = !application.branchApprovedAt;
    const onBehalf = firstApproval && user.accountRole !== 'BR';
    if (firstApproval) application.set({ branchApprovedBy: user.id, branchApprovedAt: now, branchApprovedOnBehalf: onBehalf });

    if (isBranchView(user)) {
      await this.commit(application, req, onBehalf ? 'branch_approved_on_behalf' : 'branch_approved');
      await this.notify(application, req, {
        branchPermission: view, hoPermission: review, title: `${this.label} approved at the branch, awaiting final approval`
      });
      return this.present(application, req);
    }

    if (onBehalf) this.record(application, user, 'branch_approved_on_behalf');
    application.set({ status: 'approved', approvedBy: user.id, approvedAt: now });
    await this.commit(application, req, 'approved', { onBehalf });
    await this.notify(application, req, {
      branchPermission: view,
      hoPermission: finish,
      title: `${this.label} approved, awaiting payment`,
      ...(onBehalf && { detail: 'Head Office also approved on behalf of the Branch Manager' })
    });
    return this.present(application, req);
  }

  static async reject(req) {
    const application = await this.loadFor(req, 'reject');
    const atBranch = isBranchView(req.user);
    const { reason } = req.body;
    application.set({
      status: 'rejected',
      rejectedBy: req.user.id,
      rejectedAt: new Date(),
      rejectedStage: atBranch ? 'branch' : 'head_office',
      rejectionReason: reason
    });
    const branchAction = req.user.accountRole === 'BR' ? 'branch_rejected' : 'branch_rejected_on_behalf';
    await this.commit(application, req, atBranch ? branchAction : 'rejected', { note: reason });
    await this.notify(application, req, {
      branchPermission: this.permissions.view,
      ...(atBranch && { hoPermission: this.permissions.review }),
      title: `${this.label} rejected${atBranch ? ' at the branch' : ''}`,
      detail: `Reason: ${reason}`
    });
    return this.present(application, req);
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

  static record(application, user, action, { note, changes } = {}) {
    application.history.push({
      action,
      status: application.status,
      by: user.id,
      byName: user.name || user.username || user.email,
      at: new Date(),
      ...(note && { note }),
      ...(changes && { changes })
    });
  }

  // Adds the history entry and saves. Every change to an application goes through here.
  static async commit(application, req, action, { onBehalf, ...entry } = {}) {
    this.record(application, req.user, action, entry);
    try {
      await application.save();
    } catch (error) {
      if (error.name === 'VersionError') throw this.changedError();
      throw error;
    }
    const branch = application.branch?._id || application.branch;
    req.activity = {
      branchId: branch.toString(),
      detail: `${application.reference}${onBehalf ? ' (also approved on behalf of the Branch Manager)' : ''}`
    };
    // The details stay in the application's own history; bank and ID data are not copied to the audit log.
    logAudit({
      user: req.user,
      action: action === 'submitted' ? AUDIT_ACTIONS.CREATE : AUDIT_ACTIONS.STATUS,
      resource: this.resource,
      resourceId: application._id.toString(),
      newDoc: { reference: application.reference, action, status: application.status },
      req,
      extra: { branchId: branch.toString() }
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
        needsAnotherApprover: this.needsAnotherApprover(application, req.user)
      }
    };
  }

  static searchFilter(req) {
    if (!req.query.search) return {};
    const regex = new RegExp(escapeRegex(req.query.search), 'i');
    return { $or: this.searchFields.map((field) => ({ [field]: regex })) };
  }

  static listQuery(req) {
    return { ...this.scope(req), ...this.searchFilter(req), ...(req.query.status && { status: req.query.status }) };
  }

  // Complete records for a download: one application (?id=) with its history, or all that match the filters.
  static async exportRecords(req) {
    const { id } = req.query;
    const records = await this.model.find(id ? { ...this.scope(req), _id: id } : this.listQuery(req))
      .select(`-original -photos -photo${id ? '' : ' -history'}`)
      .populate([{ path: 'branch', select: 'name code' }, ...this.people.map((path) => ({ path, select: 'name' }))])
      .sort({ submittedAt: -1 }).lean();
    if (id && !records.length) throw new NotFoundError(`${this.label} not found`);
    logExport(req, this.resource, records.length);
    return { records };
  }

  static async list(req) {
    const { page, limit, skip } = parsePagination(req.query);
    const query = this.listQuery(req);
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
