import { asyncHandler } from '../utils/asyncHandler.js';
import { success } from '../utils/response.js';
import RecycleBinService from '../services/RecycleBinService.js';

class RecycleBinController {
  list = asyncHandler(async (req, res) => {
    success(res, await RecycleBinService.list(req), 'Deleted records fetched successfully');
  });

  export = asyncHandler(async (req, res) => {
    success(res, await RecycleBinService.exportRecords(req), 'Deleted records ready to download');
  });

  counts = asyncHandler(async (req, res) => {
    success(res, await RecycleBinService.counts(req), 'Recycle Bin totals fetched successfully');
  });

  restore = asyncHandler(async (req, res) => {
    await RecycleBinService.restore(req);
    success(res, {}, 'Record restored successfully');
  });

  destroy = asyncHandler(async (req, res) => {
    await RecycleBinService.destroy(req);
    success(res, {}, 'Record permanently deleted');
  });
}

export default new RecycleBinController();
