const ApiError = require('./ApiError');
const { ORDER_STATUS } = require('../constants');

const HOUR_MS = 60 * 60 * 1000;
const IST_OFFSET = '+05:30';

const deliveryTimestamp = (date, time) => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new ApiError(400, 'Delivery date must be YYYY-MM-DD');
  }
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new ApiError(400, 'Delivery time must be HH:mm in India time (IST)');
  }

  const [year, month, day] = date.split('-').map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    throw new ApiError(400, 'Delivery date is invalid');
  }

  return Date.parse(`${date}T${time}:00${IST_OFFSET}`);
};

exports.deliveryTimestamp = deliveryTimestamp;

exports.assertAdvanceBooking = (date, time, now = Date.now()) => {
  if (deliveryTimestamp(date, time) - now < 24 * HOUR_MS) {
    throw new ApiError(400, 'Orders must be placed at least 24 hours before delivery');
  }
};

exports.assertCancellationWindow = (order, now = Date.now()) => {
  if (!order.deliveryTime) {
    if ([ORDER_STATUS.PAYMENT_PENDING, ORDER_STATUS.PLACED].includes(order.status)) return;
    throw new ApiError(409, 'Cannot determine the cancellation deadline for this order');
  }

  const cancellationDeadline = deliveryTimestamp(order.startDate, order.deliveryTime) - 10 * HOUR_MS;
  if (now > cancellationDeadline) {
    throw new ApiError(409, 'Orders can only be cancelled at least 10 hours before delivery');
  }
};
