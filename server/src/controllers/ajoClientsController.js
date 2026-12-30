import { asyncHandler } from '../utils/asyncHandler.js';
import { success } from '../utils/response.js';
import AjoClientsService from '../services/AjoClientsService.js';

class AjoClientsController {
  list = asyncHandler(async (req, res) => {
    success(res, await AjoClientsService.list(req), 'Ajo clients fetched successfully');
  });

  stats = asyncHandler(async (req, res) => {
    success(res, await AjoClientsService.stats(req), 'Ajo client statistics fetched successfully');
  });

  export = asyncHandler(async (req, res) => {
    success(res, await AjoClientsService.exportRecords(req), 'Ajo clients ready to download');
  });

  getById = asyncHandler(async (req, res) => {
    success(res, await AjoClientsService.getById(req), 'Ajo client fetched successfully');
  });

  photo = asyncHandler(async (req, res) => {
    await AjoClientsService.sendPhoto(req, res);
  });

  create = asyncHandler(async (req, res) => {
    success(res, await AjoClientsService.create(req), 'Ajo client registered successfully', 201);
  });

  update = asyncHandler(async (req, res) => {
    success(res, await AjoClientsService.update(req), 'Ajo client updated successfully');
  });

  delete = asyncHandler(async (req, res) => {
    await AjoClientsService.delete(req);
    success(res, {}, 'Ajo client moved to the Recycle Bin');
  });
}

export default new AjoClientsController();
