import { asyncHandler } from '../utils/asyncHandler.js';
import { success } from '../utils/response.js';
import RegClientsService from '../services/RegClientsService.js';

const respond = (action, message, status = 200) =>
  asyncHandler(async (req, res) => {
    success(res, (await RegClientsService[action](req)) || {}, message, status);
  });

export default {
  list: respond('list', 'Reg clients fetched successfully'),
  export: respond('exportRecords', 'Reg clients ready to download'),
  create: respond('create', 'Client moved to Reg Clients', 201),
  update: respond('update', 'Reg client updated successfully'),
  return: respond('returnToLoanClients', 'Client returned to Loan Clients'),
  delete: respond('delete', 'Reg client moved to the Recycle Bin')
};
