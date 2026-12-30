import express from 'express';
import Joi from 'joi';
import InAppNotificationService from '../services/InAppNotificationService.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validation.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { success } from '../utils/response.js';

const router = express.Router();
const readSchema = Joi.object({ body: Joi.object({ id: Joi.string().hex().length(24) }) });

// Each user only ever reaches their own notifications.
router.use(protect);

router.get('/', asyncHandler(async (req, res) => {
  success(res, await InAppNotificationService.list(req), 'Notifications fetched successfully');
}));
router.post('/read', validate(readSchema), asyncHandler(async (req, res) => {
  await InAppNotificationService.markRead(req);
  success(res, {}, 'Notifications marked as read');
}));

export default router;
