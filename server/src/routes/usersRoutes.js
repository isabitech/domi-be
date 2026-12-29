import express from 'express';
import usersController from '../controllers/usersController.js';
import { protect, authorizeAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validation.js';
import { tryCatch } from '../utils/asyncHandler.js';
import { userSchemas } from '../validators/userSchemas.js';

const router = express.Router();

// Only the Head Office Admin manages accounts
router.use(protect);
router.use(authorizeAdmin);

router.get('/permission-catalog', tryCatch(usersController.permissionCatalog));
router.get('/', validate(userSchemas.list), tryCatch(usersController.list));
router.post('/', validate(userSchemas.create), tryCatch(usersController.create));
router.put('/:id', validate(userSchemas.update), tryCatch(usersController.update));
router.delete('/:id', validate(userSchemas.delete), tryCatch(usersController.delete));
router.post('/:id/reset-password', validate(userSchemas.resetPassword), tryCatch(usersController.resetPassword));
router.get('/:id', tryCatch(usersController.getById));

export default router;
