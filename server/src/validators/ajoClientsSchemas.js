import Joi from 'joi';

const id = Joi.string().hex().length(24);
const phone = Joi.string().trim().pattern(/^[0-9+\-\s()]{7,20}$/).messages({ 'string.pattern.base': 'Phone number is not valid' });
const text = Joi.string().trim().max(300);
const photo = Joi.string().max(700000).allow(null);

const fields = {
  clientName: text,
  phone,
  residentialAddress: text,
  averageContribution: Joi.number().min(0),
  nextOfKinName: text,
  nextOfKinPhone: phone,
  nextOfKinAddress: text
};
const required = Object.fromEntries(Object.entries(fields).map(([key, rule]) => [key, rule.required()]));

export const ajoClientsSchemas = {
  list: Joi.object({
    query: Joi.object({
      page: Joi.number().integer().min(1),
      limit: Joi.number().integer().min(1).max(100),
      branchId: id,
      search: Joi.string().trim().allow('')
    })
  }),
  stats: Joi.object({ query: Joi.object({ branchId: id }) }),
  byId: Joi.object({ params: Joi.object({ id: id.required() }) }),
  create: Joi.object({ body: Joi.object({ ...required, photo, branchId: id }).required() }),
  update: Joi.object({
    params: Joi.object({ id: id.required() }),
    body: Joi.object({ ...fields, photo }).min(1).required()
  })
};
