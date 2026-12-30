import express from 'express';
import controller from '../controllers/loanApplicationsController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validation.js';
import { requirePermission } from '../utils/permissions.js';
import { loanApplicationsSchemas as schemas } from '../validators/loanApplicationsSchemas.js';

const router = express.Router();

// Every loan permission includes loans:view. LoanApplicationsService.actionsFor decides
// who may edit, approve, reject, resubmit or disburse a particular application.
router.use(protect, requirePermission('loans:view'));

router.get('/', validate(schemas.list), controller.list);
router.get('/stats', validate(schemas.stats), controller.stats);
router.get('/monthly', validate(schemas.monthly), controller.monthly);
router.get('/disbursements', validate(schemas.disbursements), controller.disbursements);
router.get('/disbursements/trend', validate(schemas.monthly), controller.trend);
router.get('/export', validate(schemas.export), controller.export);
router.get('/:id', validate(schemas.byId), controller.getById);
router.get('/:id/photo/:photoId', validate(schemas.photo), controller.photo);
router.post('/', requirePermission('loans:submit'), validate(schemas.create), controller.create);
router.put('/:id', validate(schemas.update), controller.update);
router.post('/:id/resubmit', validate(schemas.act), controller.resubmit);
router.post('/:id/approve', validate(schemas.act), controller.approve);
router.post('/:id/reject', validate(schemas.reject), controller.reject);
router.post('/:id/disburse', validate(schemas.disburse), controller.disburse);

export default router;
