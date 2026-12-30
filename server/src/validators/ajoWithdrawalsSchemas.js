import Joi from 'joi';
import { AJO_WITHDRAWAL_STATUSES } from '../constants/ajoWithdrawals.js';
import { amount, bank, calendarDay, exportQuery, listQuery, params, phone, positiveAmount, sharedSchemas, text, version } from './applicationRules.js';

const sections = {
  client: Joi.object({ name: text, phone, residentialAddress: text }).required(),
  finance: Joi.object({ withdrawalAmount: positiveAmount, totalContributed: amount, charges: amount }).required(),
  dates: Joi.object({ withdrawalDate: calendarDay.required(), expectedDate: calendarDay.required() }).required(),
  bank
};
// Unknown keys are dropped, so nothing but the form can reach the record.
const form = Object.fromEntries(Object.entries(sections).map(([key, rule]) => [key, rule.options({ stripUnknown: true })]));

export const ajoWithdrawalsSchemas = {
  ...sharedSchemas,
  list: Joi.object({ query: Joi.object({ ...listQuery, status: Joi.string().valid(...AJO_WITHDRAWAL_STATUSES) }) }),
  export: Joi.object({ query: Joi.object({ ...exportQuery, status: Joi.string().valid(...AJO_WITHDRAWAL_STATUSES) }) }),
  create: Joi.object({ body: Joi.object(form).required() }),
  update: Joi.object({ params, body: Joi.object({ ...form, version }).required() })
};
