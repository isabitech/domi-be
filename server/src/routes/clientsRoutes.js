import express from 'express';
import { requirePermission } from '../utils/permissions.js';
import clientsController from '../controllers/clientsController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validation.js';
import { tryCatch } from '../utils/asyncHandler.js';
import { clientsSchemas } from '../validators/clientsSchemas.js';

const router = express.Router();

router.use(protect);

router.get('/', validate(clientsSchemas.list), tryCatch(clientsController.list));
router.get('/stats', validate(clientsSchemas.stats), tryCatch(clientsController.stats));
router.get('/summary', validate(clientsSchemas.summary), tryCatch(clientsController.summary));
router.get('/export', validate(clientsSchemas.export), tryCatch(clientsController.export));
router.get('/:id', validate(clientsSchemas.getById), tryCatch(clientsController.getById));
router.post('/', requirePermission('clients:manage'), validate(clientsSchemas.create), tryCatch(clientsController.create));
router.put('/:id', requirePermission('clients:manage'), validate(clientsSchemas.update), tryCatch(clientsController.update));
router.delete('/:id', requirePermission('clients:manage'), validate(clientsSchemas.delete), tryCatch(clientsController.delete));

export default router;
