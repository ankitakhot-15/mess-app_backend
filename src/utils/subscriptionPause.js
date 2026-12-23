const ApiError = require('./ApiError');
const { SUBSCRIPTION_STATUS } = require('../constants');

const isValidDate = (date) => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};

const assertPauseRequest = (subscription, activePauses, pauseStartDate, currentDate) => {
  if (!isValidDate(pauseStartDate)) throw new ApiError(400, 'pauseStartDate must be a valid YYYY-MM-DD date');
  if (pauseStartDate <= currentDate) {
    throw new ApiError(400, 'Past and same-day pause dates are not allowed; choose tomorrow or later');
  }
  if (subscription.status !== SUBSCRIPTION_STATUS.ACTIVE) {
    throw new ApiError(409, `Cannot pause a subscription that is ${subscription.status}`);
  }
  if (pauseStartDate < subscription.startDate || pauseStartDate > subscription.endDate) {
    throw new ApiError(400, 'Pause date must be within the active subscription period');
  }
  if (activePauses.some((pause) =>
    pause.pauseStartDate <= pauseStartDate &&
    pause.pauseEndDate >= pauseStartDate
  )) {
    throw new ApiError(409, 'This subscription already has a pause for that date');
  }
  if ((subscription.totalPausedDays || 0) + activePauses.length >= subscription.durationDays) {
    throw new ApiError(409, 'The pause limit for this subscription has been reached');
  }
};

module.exports = { isValidDate, assertPauseRequest };
