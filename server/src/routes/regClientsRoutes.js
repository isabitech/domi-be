import express from 'express';
import controller from '../controllers/regClientsController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validation.js';
import { requirePermission } from '../utils/permissions.js';
import { regClientsSchemas as schemas } from '../validators/regClientsSchemas.js';

const router = express.Router();
const canManage = requirePermission('reg-clients:manage');

router.use(protect);

router.get('/', validate(schemas.list), controller.list);
router.get('/export', validate(schemas.export), controller.export);
router.post('/', canManage, validate(schemas.create), controller.create);
router.put('/:id', canManage, validate(schemas.update), controller.update);
router.post('/:id/return', canManage, validate(schemas.byId), controller.return);
router.delete('/:id', canManage, validate(schemas.byId), controller.delete);

export default router;
