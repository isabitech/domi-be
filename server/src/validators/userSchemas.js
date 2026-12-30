import Joi from 'joi';

import { PERMISSION_KEYS } from '../utils/permissions.js';

const id = Joi.string().hex().length(24);
const role = Joi.string().valid('HO', 'BR', 'admin');
const branchIds = Joi.array().items(id).unique();
const permissions = Joi.array().items(Joi.string().valid(...PERMISSION_KEYS)).unique().allow(null);

export const userSchemas = {
  list: Joi.object({
    query: Joi.object({
      page: Joi.number().integer().min(1).optional(),
      limit: Joi.number().integer().min(1).max(100).optional(),
      role: role.optional(),
      status: Joi.string().valid('active', 'inactive', 'suspended').optional()
    })
  }),
  create: Joi.object({
    body: Joi.object({
      username: Joi.string().min(3).max(50).required(),
      email: Joi.string().email().required(),
      password: Joi.string().min(8).required(),
      role: role.required(),
      branchId: id.allow(null).optional(),
      branchIds: branchIds.optional(),
      permissions: permissions.optional()
    })
  }),
  update: Joi.object({
    params: Joi.object({ id: id.required() }),
    body: Joi.object({
      username: Joi.string().min(3).max(50).optional(),
      email: Joi.string().email().optional(),
      role: role.optional(),
      branchId: id.allow(null).optional(),
      branchIds: branchIds.optional(),
      permissions: permissions.optional(),
      status: Joi.string().valid('active', 'inactive', 'suspended').optional(),
      password: Joi.string().min(8).optional()
    })
  }),
  delete: Joi.object({ params: Joi.object({ id: id.required() }) }),
  resetPassword: Joi.object({
    params: Joi.object({ id: id.required() }),
    body: Joi.object({
      password: Joi.string().min(8).required(),
      confirm_password: Joi.string().valid(Joi.ref('password')).required().messages({ 'any.only': 'Passwords must match' })
    })
  })

};
