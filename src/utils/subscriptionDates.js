const { addDays } = require('./helpers');
const { PLAN_DAYS } = require('../constants');

const addCalendarMonths = (yyyyMmDd, months) => {
  const [year, month, day] = yyyyMmDd.split('-').map(Number);
  const monthIndex = month - 1 + months;
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const targetDay = Math.min(day, new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate());
  return new Date(Date.UTC(targetYear, targetMonth, targetDay)).toISOString().slice(0, 10);
};

const endDateForPlan = (startDate, plan) => {
  if (plan === 'MONTH') return addCalendarMonths(startDate, 1);
  return addDays(startDate, (PLAN_DAYS[plan] || 1) - 1);
};

const isRenewalWindow = (endDate, currentDate) => currentDate >= addDays(endDate, -1);

module.exports = { addCalendarMonths, endDateForPlan, isRenewalWindow };
