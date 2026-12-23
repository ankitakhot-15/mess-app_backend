const assert = require('node:assert/strict');
const test = require('node:test');
const { addCalendarMonths, endDateForPlan, isRenewalWindow } = require('../src/utils/subscriptionDates');

test('monthly subscriptions end on the matching calendar date next month', () => {
  assert.equal(addCalendarMonths('2027-01-23', 1), '2027-02-23');
  assert.equal(endDateForPlan('2027-01-23', 'MONTH'), '2027-02-23');
});

test('calendar month additions clamp to the final day of shorter months', () => {
  assert.equal(addCalendarMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addCalendarMonths('2028-01-31', 1), '2028-02-29');
});

test('week and day plan terms retain their existing inclusive date ranges', () => {
  assert.equal(endDateForPlan('2027-01-23', 'DAY'), '2027-01-23');
  assert.equal(endDateForPlan('2027-01-23', 'WEEK'), '2027-01-29');
});

test('renewal is available from the final day before expiry through post-expiry', () => {
  assert.equal(isRenewalWindow('2027-02-23', '2027-02-22'), true);
  assert.equal(isRenewalWindow('2027-02-23', '2027-02-23'), true);
  assert.equal(isRenewalWindow('2027-02-23', '2027-02-24'), true);
  assert.equal(isRenewalWindow('2027-02-23', '2027-02-21'), false);
});
