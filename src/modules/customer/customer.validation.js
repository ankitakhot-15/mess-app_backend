const { Joi, pincode, location } = require('../../utils/validators');
const { PLAN_DAYS, PAYMENT_METHOD } = require('../../constants');

const order = Joi.object({
  mavshiId: Joi.string().required(),
  plan: Joi.string().valid(...Object.keys(PLAN_DAYS)).required(),
  items: Joi.array().items(Joi.object({
    menuItemId: Joi.string().required(),
    quantity: Joi.number().integer().min(1).max(20).default(1),
  })).min(1).max(30).required(),
  startDate: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required()
    .messages({ 'string.pattern.base': 'startDate must be YYYY-MM-DD' }),
  deliveryTime: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).required()
    .messages({ 'string.pattern.base': 'deliveryTime must be HH:mm in India time (IST)' }),
  delivery: Joi.object({
    address: Joi.string().trim().min(5).max(250),
    pincode,
    areaName: Joi.string().trim().max(100),
    location,
  }),
  paymentMethod: Joi.string().valid(...Object.values(PAYMENT_METHOD)).default(PAYMENT_METHOD.ONLINE),
  notes: Joi.string().trim().max(300).allow(''),
});

const renewal = Joi.object({
  plan: Joi.string().valid(...Object.keys(PLAN_DAYS)),
  paymentMethod: Joi.string().valid(...Object.values(PAYMENT_METHOD)),
});

module.exports = { order, renewal };
