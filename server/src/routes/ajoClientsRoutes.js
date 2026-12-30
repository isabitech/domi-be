import express from 'express';
import controller from '../controllers/ajoClientsController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validation.js';
import { requirePermission } from '../utils/permissions.js';
import { tryCatch } from '../utils/asyncHandler.js';
import { ajoClientsSchemas as schemas } from '../validators/ajoClientsSchemas.js';

const router = express.Router();
const canManage = requirePermission('ajo-clients:manage');

router.use(protect);

router.get('/', validate(schemas.list), tryCatch(controller.list));
router.get('/stats', validate(schemas.stats), tryCatch(controller.stats));
router.get('/export', validate(schemas.export), tryCatch(controller.export));
router.get('/:id', validate(schemas.byId), tryCatch(controller.getById));
router.get('/:id/photo', validate(schemas.byId), tryCatch(controller.photo));
router.post('/', canManage, validate(schemas.create), tryCatch(controller.create));
router.put('/:id', canManage, validate(schemas.update), tryCatch(controller.update));
router.delete('/:id', canManage, validate(schemas.byId), tryCatch(controller.delete));

export default router;
