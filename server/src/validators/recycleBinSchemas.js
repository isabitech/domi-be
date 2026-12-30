import Joi from 'joi';
import { exportQuery } from './applicationRules.js';
import { RECYCLE_BIN_TYPES } from '../services/RecycleBinService.js';

const id = Joi.string().hex().length(24);
const type = Joi.string().valid(...RECYCLE_BIN_TYPES).required();

export const recycleBinSchemas = {
  counts: Joi.object({ query: Joi.object({ branchId: id }) }),
  list: Joi.object({
    params: Joi.object({ type }),
    query: Joi.object({
      page: Joi.number().integer().min(1),
      limit: Joi.number().integer().min(1).max(100),
      branchId: id,
      search: Joi.string().trim().allow('')
    })
  }),
  export: Joi.object({ params: Joi.object({ type }), query: Joi.object(exportQuery) }),
  record: Joi.object({ params: Joi.object({ type, id: id.required() }) })
};
