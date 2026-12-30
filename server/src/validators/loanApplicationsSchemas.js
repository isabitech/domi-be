import Joi from 'joi';
import { GENDERS, ID_TYPES, LOAN_STATUSES, LOAN_TYPES, MARITAL_STATUSES } from '../constants/loanTypes.js';
import { lagosDay } from '../utils/lagosDate.js';
import { amount, bank, calendarDay, exportQuery, id, listQuery, params, phone, positiveAmount, sharedSchemas, text, version } from './applicationRules.js';

const age = Joi.number().integer().min(18).max(120).required();
const dependants = Joi.number().integer().min(0).max(100).required();
const oneOf = (values) => Joi.string().valid(...values).required();
const day = calendarDay.custom((value, helpers) => (value > lagosDay() ? helpers.message('Date cannot be in the future') : value));
const month = Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/);

const form = {
  borrower: Joi.object({
    fullName: text,
    phone,
    gender: oneOf(GENDERS),
    idType: oneOf(ID_TYPES),
    idNumber: text,
    residentialAddress: text,
    businessAddress: text,
    occupation: text,
    age,
    dependants,
    maritalStatus: oneOf(MARITAL_STATUSES),
    businessDuration: text,
    averageMonthlyIncome: amount,
    religion: text,
    membershipDate: day.required(),
    loanNumber: text
  }).required(),
  guarantor: Joi.object({
    fullName: text,
    phone,
    residentialAddress: text,
    businessAddress: text,
    occupation: text,
    age,
    dependants,
    relationship: text
  }).required(),
  // A first-time borrower has no last loan.
  previousLoan: Joi.object({
    lastLoanDate: day.allow(null).default(null),
    lastLoanAmount: amount.optional().allow(null).default(null),
    currentSavingsBalance: amount
  }).required(),
  loan: Joi.object({
    amountApplied: positiveAmount,
    loanType: oneOf(LOAN_TYPES),
    outstandingLoan: amount,
    savings: amount,
    insurance: amount,
    form: amount,
    registration: amount,
    fines: amount
  }).required(),
  bank,
  photo: Joi.string().max(700000).allow(null)
};
// Unknown keys are dropped, so nothing but the form can reach the record.
const strip = { stripUnknown: true };
const cleanForm = Object.fromEntries(Object.entries(form).map(([key, rule]) => [key, key === 'photo' ? rule : rule.options(strip)]));

export const loanApplicationsSchemas = {
  ...sharedSchemas,
  list: Joi.object({
    query: Joi.object({ ...listQuery, status: Joi.string().valid(...LOAN_STATUSES) })
  }),
  export: Joi.object({ query: Joi.object({ ...exportQuery, status: Joi.string().valid(...LOAN_STATUSES), month }) }),
  monthly: Joi.object({ query: Joi.object({ branchId: id, month }) }),
  disbursements: Joi.object({ query: Joi.object({ ...listQuery, month }) }),
  photo: Joi.object({ params: Joi.object({ id: id.required(), photoId: id.required() }) }),
  create: Joi.object({ body: Joi.object(cleanForm).required() }),
  update: Joi.object({ params, body: Joi.object({ ...cleanForm, version }).required() }),
  disburse: Joi.object({ params, body: Joi.object({ version, disbursementDate: day }).required() })
};
