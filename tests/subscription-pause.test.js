const assert = require('node:assert/strict');
const test = require('node:test');
const { isValidDate, assertPauseRequest } = require('../src/utils/subscriptionPause');

const subscription = {
  status: 'ACTIVE',
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  durationDays: 30,
  totalPausedDays: 0,
};

test('pause dates must be valid calendar dates', () => {
  assert.equal(isValidDate('2026-12-15'), true);
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('2026/12/15'), false);
});

test('a one-day pause must be in the future and inside the subscription term', () => {
  assert.doesNotThrow(() => assertPauseRequest(subscription, [], '2026-12-20', '2026-12-19'));
  assert.throws(
    () => assertPauseRequest(subscription, [], '2026-12-18', '2026-12-19'),
    (error) => error.statusCode === 400,
  );
  assert.throws(
    () => assertPauseRequest(subscription, [], '2026-12-19', '2026-12-19'),
    (error) => error.statusCode === 400,
  );
  assert.throws(
    () => assertPauseRequest(subscription, [], '2027-01-01', '2026-12-19'),
    (error) => error.statusCode === 400,
  );
});

test('pause requests reject overlaps and enforce the plan-duration limit', () => {
  const activePause = [{ pauseStartDate: '2026-12-20', pauseEndDate: '2026-12-20' }];
  assert.throws(
    () => assertPauseRequest(subscription, activePause, '2026-12-20', '2026-12-19'),
    (error) => error.statusCode === 409,
  );
  assert.throws(
    () => assertPauseRequest(
      { ...subscription, totalPausedDays: 30 },
      [],
      '2026-12-20',
      '2026-12-19',
    ),
    (error) => error.statusCode === 409,
  );
});

test('only active subscriptions can be paused', () => {
  assert.throws(
    () => assertPauseRequest({ ...subscription, status: 'PAUSED' }, [], '2026-12-20', '2026-12-19'),
    (error) => error.statusCode === 409,
  );
});
