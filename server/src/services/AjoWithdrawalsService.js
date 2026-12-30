import AjoWithdrawal from '../models/AjoWithdrawal.js';
import Counter from '../models/Counter.js';
import ApplicationWorkflow, { can, cents, isBranchView, naira } from './ApplicationWorkflow.js';
import { AJO_WITHDRAWAL_STATUSES } from '../constants/ajoWithdrawals.js';
import { lagosDay } from '../utils/lagosDate.js';

class AjoWithdrawalsService extends ApplicationWorkflow {
  static model = AjoWithdrawal;
  static label = 'Ajo withdrawal';
  static resource = 'ajo_withdrawal';
  static link = '/app/ajo-withdrawals';
  static statuses = AJO_WITHDRAWAL_STATUSES;
  static sections = ['client', 'finance', 'dates', 'bank'];
  static searchFields = ['reference', 'client.name', 'client.phone'];
  static listFields = 'reference branch status client.name client.phone finance totalPayable dates submittedBy submittedAt rejectionReason';
  static people = ['submittedBy', 'approvedBy', 'rejectedBy', 'completedBy'];

  static describe(withdrawal) {
    return `${withdrawal.client.name}, ${naira(withdrawal.totalPayable)}`;
  }

  static calculate(finance) {
    return { totalPayable: cents(finance.totalContributed - finance.charges) };
  }

  // The single definition of who may do what, and when. The screens show buttons from this list.
  static actionsFor(withdrawal, user) {
    const { status } = withdrawal;
    if (isBranchView(user)) {
      return status === 'rejected' && can(user, 'ajo-withdrawals:submit') ? ['edit', 'resubmit'] : [];
    }
    if (status === 'pending' && can(user, 'ajo-withdrawals:review')) return ['edit', 'approve', 'reject'];
    if (status === 'rejected' && can(user, 'ajo-withdrawals:review')) return ['edit'];
    if (status === 'approved' && can(user, 'ajo-withdrawals:complete')) return ['complete'];
    return [];
  }

  static async create(req) {
    const branch = this.submittingBranch(req);
    const form = Object.fromEntries(this.sections.map((key) => [key, req.body[key]]));
    const calculated = this.calculate(form.finance);
    const year = lagosDay().slice(0, 4);
    const number = await Counter.next(`ajo-withdrawal-${year}`);
    const withdrawal = new AjoWithdrawal({
      ...form,
      ...calculated,
      reference: `AW-${year}-${String(number).padStart(5, '0')}`,
      branch,
      status: 'pending',
      submittedBy: req.user.id,
      submittedAt: new Date(),
      original: { ...form, ...calculated }
    });
    await this.commit(withdrawal, req, 'submitted');
    await this.notify(withdrawal, req, { hoPermission: 'ajo-withdrawals:review', title: 'New Ajo withdrawal application' });
    return this.present(withdrawal, req);
  }

  static async update(req) {
    const withdrawal = await this.loadFor(req, 'edit');
    const changes = this.applyForm(withdrawal, req.body);
    if (changes.length) {
      this.applyCalculation(withdrawal, this.calculate(withdrawal.finance), changes);
      await this.commit(withdrawal, req, 'edited', { changes });
      if (!isBranchView(req.user)) {
        await this.notify(withdrawal, req, { branchPermission: 'ajo-withdrawals:view', title: 'Head Office edited an Ajo withdrawal' });
      }
    }
    return this.present(withdrawal, req);
  }

  static async resubmit(req) {
    const withdrawal = await this.loadFor(req, 'resubmit');
    withdrawal.set({
      status: 'pending', submittedBy: req.user.id, submittedAt: new Date(),
      rejectedBy: undefined, rejectedAt: undefined, rejectionReason: undefined
    });
    await this.commit(withdrawal, req, 'resubmitted');
    await this.notify(withdrawal, req, { hoPermission: 'ajo-withdrawals:review', title: 'Ajo withdrawal corrected and resubmitted' });
    return this.present(withdrawal, req);
  }

  static async approve(req) {
    const withdrawal = await this.loadFor(req, 'approve');
    withdrawal.set({ status: 'approved', approvedBy: req.user.id, approvedAt: new Date() });
    await this.commit(withdrawal, req, 'approved');
    await this.notify(withdrawal, req, {
      branchPermission: 'ajo-withdrawals:view', hoPermission: 'ajo-withdrawals:complete', title: 'Ajo withdrawal approved, awaiting payment'
    });
    return this.present(withdrawal, req);
  }

  static async reject(req) {
    const withdrawal = await this.loadFor(req, 'reject');
    const { reason } = req.body;
    withdrawal.set({ status: 'rejected', rejectedBy: req.user.id, rejectedAt: new Date(), rejectionReason: reason });
    await this.commit(withdrawal, req, 'rejected', { note: reason });
    await this.notify(withdrawal, req, {
      branchPermission: 'ajo-withdrawals:view', title: 'Ajo withdrawal rejected', detail: `Reason: ${reason}`
    });
    return this.present(withdrawal, req);
  }

  // Approval is not proof of payment: this confirms that the client was actually paid.
  static async complete(req) {
    const withdrawal = await this.loadFor(req, 'complete');
    withdrawal.set({ status: 'successful', completedBy: req.user.id, completedAt: new Date() });
    await this.commit(withdrawal, req, 'completed');
    await this.notify(withdrawal, req, {
      branchPermission: 'ajo-withdrawals:view', hoPermission: 'ajo-withdrawals:review', title: 'Ajo withdrawal paid successfully'
    });
    return this.present(withdrawal, req);
  }
}

export default AjoWithdrawalsService;
