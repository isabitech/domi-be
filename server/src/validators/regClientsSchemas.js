import Joi from 'joi';
import { MOVE_REASONS } from '../constants/clientTypes.js';
import { amount, exportQuery, id, listQuery, params, phone, text } from './applicationRules.js';

const reason = Joi.string().valid(...MOVE_REASONS);
const fields = {
  clientName: text,
  phone,
  residentialAddress: text,
  guarantorName: text,
  guarantorPhone: phone,
  guarantorAddress: text,
  reason: reason.required(),
  savingsAmount: amount,
  loanAmount: amount,
  boInCharge: text,
  bmInCharge: text
};

export const regClientsSchemas = {
  list: Joi.object({ query: Joi.object({ ...listQuery, reason }) }),
  export: Joi.object({ query: Joi.object({ ...exportQuery, reason }) }),
  byId: Joi.object({ params }),
  create: Joi.object({ body: Joi.object({ ...fields, clientId: id, branchId: id }).required() }),
  update: Joi.object({ params, body: Joi.object(fields).required() })
};
