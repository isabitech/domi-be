import { asyncHandler } from '../utils/asyncHandler.js';
import { success } from '../utils/response.js';
import LoanApplicationsService from '../services/LoanApplicationsService.js';

const respond = (action, message, status = 200) =>
  asyncHandler(async (req, res) => {
    success(res, await LoanApplicationsService[action](req), message, status);
  });

export default {
  list: respond('list', 'Loan applications fetched successfully'),
  stats: respond('stats', 'Loan application statistics fetched successfully'),
  monthly: respond('monthly', 'Monthly disbursement totals fetched successfully'),
  disbursements: respond('disbursements', 'Disbursement roll fetched successfully'),
  trend: respond('trend', 'Disbursement performance fetched successfully'),
  export: respond('exportRecords', 'Loan applications ready to download'),
  getById: respond('getById', 'Loan application fetched successfully'),
  photo: asyncHandler((req, res) => LoanApplicationsService.sendPhoto(req, res)),
  create: respond('create', 'Loan application submitted successfully', 201),
  update: respond('update', 'Loan application updated successfully'),
  resubmit: respond('resubmit', 'Loan application resubmitted successfully'),
  approve: respond('approve', 'Loan application approved'),
  reject: respond('reject', 'Loan application rejected'),
  disburse: respond('disburse', 'Loan disbursement confirmed')
};
