import { asyncHandler } from '../utils/asyncHandler.js';
import { success } from '../utils/response.js';
import AjoWithdrawalsService from '../services/AjoWithdrawalsService.js';

const respond = (action, message, status = 200) =>
  asyncHandler(async (req, res) => {
    success(res, await AjoWithdrawalsService[action](req), message, status);
  });

export default {
  list: respond('list', 'Ajo withdrawals fetched successfully'),
  stats: respond('stats', 'Ajo withdrawal statistics fetched successfully'),
  export: respond('exportRecords', 'Ajo withdrawals ready to download'),
  getById: respond('getById', 'Ajo withdrawal fetched successfully'),
  create: respond('create', 'Ajo withdrawal submitted successfully', 201),
  update: respond('update', 'Ajo withdrawal updated successfully'),
  resubmit: respond('resubmit', 'Ajo withdrawal resubmitted successfully'),
  approve: respond('approve', 'Ajo withdrawal approved'),
  reject: respond('reject', 'Ajo withdrawal rejected'),
  complete: respond('complete', 'Ajo withdrawal payment confirmed')
};
