import Counter from '../models/Counter.js';
import LoanApplication from '../models/LoanApplication.js';
import ApplicationWorkflow, { can, cents, isBranchView, naira } from './ApplicationWorkflow.js';
import PhotoService from './PhotoService.js';
import { LOAN_STATUSES } from '../constants/loanTypes.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { lagosDay } from '../utils/lagosDate.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';

const DEDUCTIONS = ['outstandingLoan', 'savings', 'insurance', 'form', 'registration', 'fines'];

class LoanApplicationsService extends ApplicationWorkflow {
  static model = LoanApplication;
  static label = 'Loan application';
  static resource = 'loan_application';
  static link = '/app/loans';
  static statuses = LOAN_STATUSES;
  static sections = ['borrower', 'guarantor', 'previousLoan', 'loan', 'bank'];
  static searchFields = ['reference', 'borrower.fullName', 'borrower.phone', 'borrower.loanNumber'];
  static listFields = 'reference branch status borrower.fullName borrower.phone borrower.loanNumber loan.loanType loan.amountApplied '
    + 'totalDeductions netPayable submittedBy submittedAt rejectionReason disbursementDate';
  static people = ['submittedBy', 'branchApprovedBy', 'approvedBy', 'rejectedBy', 'disbursedBy'];

  static describe(loan) {
    return `${loan.borrower.fullName}, ${naira(loan.loan.amountApplied)}`;
  }

  static refusal(loan, user, action) {
    if (action === 'approve' && loan.status === 'awaiting_branch' && this.isSubmitter(loan, user)) {
      return 'You submitted this application, so another authorised user must give the first approval';
    }
    return super.refusal(loan, user, action);
  }

  // Net payable = amount applied for - the six separate deductions. Never blocks a submission.
  static calculate(loan) {
    const totalDeductions = cents(DEDUCTIONS.reduce((sum, key) => sum + loan[key], 0));
    return { totalDeductions, netPayable: cents(loan.amountApplied - totalDeductions) };
  }

  // The single definition of who may do what, and when. The screens show buttons from this list.
  static actionsFor(loan, user) {
    const { status } = loan;
    if (isBranchView(user)) {
      if (status === 'rejected' && can(user, 'loans:submit')) return ['edit', 'resubmit'];
      if (status === 'awaiting_branch' && can(user, 'loans:branch-approve') && !this.isSubmitter(loan, user)) {
        return ['approve', 'reject'];
      }
      return [];
    }
    if (status === 'pending' && can(user, 'loans:review')) return ['edit', 'approve', 'reject'];
    if (status === 'rejected' && can(user, 'loans:review')) return ['edit'];
    if (status === 'approved' && can(user, 'loans:disburse')) return ['disburse'];
    return [];
  }

  // Successful loans only, placed in the month in which the money was actually paid out.
  // A negative net means that nothing was paid to the client, so it counts as zero.
  static async monthly(req) {
    const month = req.query.month || lagosDay().slice(0, 7);
    const branches = await this.branchesInScope(req);
    const rows = await LoanApplication.aggregate([
      {
        $match: {
          branch: { $in: branches.map((b) => b._id) },
          status: 'successful',
          disbursementDate: { $gte: `${month}-01`, $lte: `${month}-31` }
        }
      },
      { $group: { _id: '$branch', count: { $sum: 1 }, amount: { $sum: '$loan.amountApplied' }, net: { $sum: { $max: [0, '$netPayable'] } } } }
    ]);
    const byBranch = new Map(rows.map((row) => [row._id.toString(), row]));
    const list = branches.map((b) => {
      const row = byBranch.get(b._id.toString());
      return {
        branchId: b._id, branchName: b.name, branchCode: b.code,
        count: row?.count || 0, amount: cents(row?.amount || 0), net: cents(row?.net || 0)
      };
    });
    const sum = (key) => cents(list.reduce((total, row) => total + row[key], 0));
    return { month, count: sum('count'), amount: sum('amount'), net: sum('net'), branches: list };
  }

  // The Disbursement Roll: read straight from the Successful loans, so it always matches them.
  static async disbursements(req) {
    const { page, limit, skip } = parsePagination(req.query);
    const month = req.query.month || lagosDay().slice(0, 7);
    const query = {
      ...this.scope(req),
      ...this.searchFilter(req),
      status: 'successful',
      disbursementDate: { $gte: `${month}-01`, $lte: `${month}-31` }
    };
    const [disbursements, total] = await Promise.all([
      LoanApplication.find(query).select(`${this.listFields} disbursedBy disbursedAt`)
        .populate('branch', 'name code').populate('disbursedBy', 'name')
        .sort({ disbursementDate: -1, disbursedAt: -1 }).skip(skip).limit(limit).lean(),
      LoanApplication.countDocuments(query)
    ]);
    return { month, disbursements, total, pagination: buildPaginationMeta(total, page, limit) };
  }

  // Disbursement performance: the twelve months ending with the selected one. Empty months show 0.
  static async trend(req) {
    const end = req.query.month || lagosDay().slice(0, 7);
    const [year, monthNumber] = end.split('-').map(Number);
    const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(year, monthNumber - 12 + i, 1)).toISOString().slice(0, 7));
    const branches = await this.branchesInScope(req);
    const rows = await LoanApplication.aggregate([
      {
        $match: {
          branch: { $in: branches.map((b) => b._id) },
          status: 'successful',
          disbursementDate: { $gte: `${months[0]}-01`, $lte: `${end}-31` }
        }
      },
      { $group: { _id: { $substrBytes: ['$disbursementDate', 0, 7] }, count: { $sum: 1 }, amount: { $sum: '$loan.amountApplied' } } }
    ]);
    const byMonth = new Map(rows.map((row) => [row._id, row]));
    return { months: months.map((month) => ({ month, count: byMonth.get(month)?.count || 0, amount: cents(byMonth.get(month)?.amount || 0) })) };
  }

  // Serves the current photograph or an earlier one kept for the history.
  static async sendPhoto(req, res) {
    const loan = await this.findAccessible(req);
    if (!loan.photos.some((id) => id.toString() === req.params.photoId)) throw new NotFoundError('Photograph not found');
    await PhotoService.send(res, req.params.photoId);
  }

  static async create(req) {
    const branch = this.submittingBranch(req);
    const form = Object.fromEntries(this.sections.map((key) => [key, req.body[key]]));
    const photo = req.body.photo ? await PhotoService.save(req.body.photo, req.user.id) : null;
    const year = lagosDay().slice(0, 4);
    const number = await Counter.next(`loan-${year}`);
    const calculated = this.calculate(form.loan);

    const loan = new LoanApplication({
      ...form,
      ...calculated,
      reference: `LN-${year}-${String(number).padStart(5, '0')}`,
      branch,
      status: 'awaiting_branch',
      photo,
      photos: photo ? [photo] : [],
      submittedBy: req.user.id,
      submittedAt: new Date(),
      original: { ...form, ...calculated, photo }
    });
    await this.commit(loan, req, 'submitted');
    await this.notify(loan, req, {
      branchPermission: 'loans:branch-approve', title: 'Loan application awaiting first approval'
    });
    return this.present(loan, req);
  }

  static async update(req) {
    const loan = await this.loadFor(req, 'edit');
    const oldPhoto = loan.photo;
    const changes = this.applyForm(loan, req.body);

    // photo: data URL = replace, null = remove, absent = keep. Old pictures stay for the history.
    if (req.body.photo || (req.body.photo === null && loan.photo)) {
      const photo = req.body.photo ? await PhotoService.save(req.body.photo, req.user.id) : null;
      changes.push({ field: 'photo', from: oldPhoto, to: photo });
      loan.photo = photo;
      if (photo) loan.photos.push(photo);
    }

    if (changes.length) {
      this.applyCalculation(loan, this.calculate(loan.loan), changes);
      await this.commit(loan, req, 'edited', { changes });
      if (!isBranchView(req.user)) {
        await this.notify(loan, req, { branchPermission: 'loans:view', title: 'Head Office edited a loan application' });
      }
    }
    return this.present(loan, req);
  }

  // A corrected application goes through both approvals again.
  static async resubmit(req) {
    const loan = await this.loadFor(req, 'resubmit');
    ['branchApprovedBy', 'branchApprovedAt', 'rejectedBy', 'rejectedAt', 'rejectedStage', 'rejectionReason']
      .forEach((key) => { loan[key] = undefined; });
    loan.set({ status: 'awaiting_branch', submittedBy: req.user.id, submittedAt: new Date() });
    await this.commit(loan, req, 'resubmitted');
    await this.notify(loan, req, {
      branchPermission: 'loans:branch-approve', title: 'Loan application resubmitted, awaiting first approval'
    });
    return this.present(loan, req);
  }

  // First approval at the branch, final approval at Head Office.
  static async approve(req) {
    const loan = await this.loadFor(req, 'approve');
    const atBranch = loan.status === 'awaiting_branch';
    loan.set(atBranch
      ? { status: 'pending', branchApprovedBy: req.user.id, branchApprovedAt: new Date() }
      : { status: 'approved', approvedBy: req.user.id, approvedAt: new Date() });
    await this.commit(loan, req, atBranch ? 'branch_approved' : 'approved');
    await this.notify(loan, req, {
      branchPermission: 'loans:view',
      hoPermission: atBranch ? 'loans:review' : 'loans:disburse',
      title: atBranch ? 'Loan application pending at Head Office' : 'Loan approved, awaiting disbursement'
    });
    return this.present(loan, req);
  }

  static async reject(req) {
    const loan = await this.loadFor(req, 'reject');
    const atBranch = loan.status === 'awaiting_branch';
    const { reason } = req.body;
    loan.set({
      status: 'rejected',
      rejectedBy: req.user.id,
      rejectedAt: new Date(),
      rejectedStage: atBranch ? 'branch' : 'head_office',
      rejectionReason: reason
    });
    await this.commit(loan, req, atBranch ? 'branch_rejected' : 'rejected', { note: reason });
    await this.notify(loan, req, {
      branchPermission: 'loans:view', title: 'Loan application rejected', detail: `Reason: ${reason}`
    });
    return this.present(loan, req);
  }

  static async disburse(req) {
    const loan = await this.loadFor(req, 'disburse');
    const today = lagosDay();
    const disbursementDate = req.body.disbursementDate || today;
    if (disbursementDate > today) throw new ValidationError('The disbursement date cannot be in the future');
    if (disbursementDate < lagosDay(loan.approvedAt)) {
      throw new ValidationError('The disbursement date cannot be before the final approval');
    }
    loan.set({ status: 'successful', disbursedBy: req.user.id, disbursedAt: new Date(), disbursementDate });
    await this.commit(loan, req, 'disbursed', { note: `Disbursed on ${disbursementDate.split('-').reverse().join('/')}` });
    await this.notify(loan, req, {
      branchPermission: 'loans:view', hoPermission: 'loans:review', title: 'Loan disbursed successfully'
    });
    return this.present(loan, req);
  }
}

export default LoanApplicationsService;
