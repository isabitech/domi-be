import express from 'express';
import controller from '../controllers/recycleBinController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validation.js';
import { requirePermission } from '../utils/permissions.js';
import { tryCatch } from '../utils/asyncHandler.js';
import { recycleBinSchemas as schemas } from '../validators/recycleBinSchemas.js';

const router = express.Router();

router.use(protect);

router.get('/counts', validate(schemas.counts), tryCatch(controller.counts));
router.get('/:type', validate(schemas.list), tryCatch(controller.list));
router.get('/:type/export', validate(schemas.export), tryCatch(controller.export));
router.post('/:type/:id/restore', requirePermission('recycle-bin:restore'), validate(schemas.record), tryCatch(controller.restore));
router.delete('/:type/:id', requirePermission('recycle-bin:purge'), validate(schemas.record), tryCatch(controller.destroy));

export default router;
