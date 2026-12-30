import express from 'express';
import controller from '../controllers/ajoWithdrawalsController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validation.js';
import { requirePermission } from '../utils/permissions.js';
import { ajoWithdrawalsSchemas as schemas } from '../validators/ajoWithdrawalsSchemas.js';

const router = express.Router();

// Every withdrawal permission includes ajo-withdrawals:view. AjoWithdrawalsService.actionsFor
// decides who may edit, approve, reject, resubmit or complete a particular withdrawal.
router.use(protect, requirePermission('ajo-withdrawals:view'));

router.get('/', validate(schemas.list), controller.list);
router.get('/stats', validate(schemas.stats), controller.stats);
router.get('/export', validate(schemas.export), controller.export);
router.get('/:id', validate(schemas.byId), controller.getById);
router.post('/', requirePermission('ajo-withdrawals:submit'), validate(schemas.create), controller.create);
router.put('/:id', validate(schemas.update), controller.update);
router.post('/:id/resubmit', validate(schemas.act), controller.resubmit);
router.post('/:id/approve', validate(schemas.act), controller.approve);
router.post('/:id/reject', validate(schemas.reject), controller.reject);
router.post('/:id/complete', validate(schemas.act), controller.complete);

export default router;
