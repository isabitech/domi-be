import Joi from 'joi';
import { isCalendarDay } from '../utils/lagosDate.js';

// Rules shared by loan applications and Ajo withdrawals.
export const id = Joi.string().hex().length(24);
export const params = Joi.object({ id: id.required() });
export const version = Joi.number().integer().min(0).required();
export const text = Joi.string().trim().max(300).required();
export const phone = Joi.string().trim().pattern(/^[0-9+\-\s()]{7,20}$/).required()
  .messages({ 'string.pattern.base': 'Phone number is not valid' });
export const amount = Joi.number().min(0).max(1e12).precision(2).required();
export const positiveAmount = Joi.number().greater(0).max(1e12).precision(2).required();
export const calendarDay = Joi.string().custom((value, helpers) =>
  (isCalendarDay(value) ? value : helpers.message('Date must be a valid YYYY-MM-DD day')));
export const bank = Joi.object({
  accountNumber: Joi.string().trim().pattern(/^\d{10}$/).required().messages({ 'string.pattern.base': 'Account number must be 10 digits' }),
  accountName: text,
  bankName: text
}).required();

export const listQuery = {
  page: Joi.number().integer().min(1),
  limit: Joi.number().integer().min(1).max(100),
  branchId: id,
  search: Joi.string().trim().allow('')
};

export const exportQuery = { id, branchId: id, search: listQuery.search };

export const sharedSchemas = {
  stats: Joi.object({ query: Joi.object({ branchId: id }) }),
  byId: Joi.object({ params }),
  act: Joi.object({ params, body: Joi.object({ version }).required() }),
  reject: Joi.object({ params, body: Joi.object({ version, reason: Joi.string().trim().min(3).max(1000).required() }).required() })
};
