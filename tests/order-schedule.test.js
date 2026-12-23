const assert = require('node:assert/strict');
const test = require('node:test');
const orderSchedule = require('../src/utils/orderSchedule');

const now = Date.parse('2026-12-14T12:00:00+05:30');

test('delivery dates and times are interpreted as India Standard Time', () => {
  assert.equal(
    orderSchedule.deliveryTimestamp('2026-12-15', '12:00'),
    Date.parse('2026-12-15T12:00:00+05:30'),
  );
});

test('orders require at least 24 hours of advance notice', () => {
  assert.doesNotThrow(() => orderSchedule.assertAdvanceBooking('2026-12-15', '12:00', now));
  assert.throws(
    () => orderSchedule.assertAdvanceBooking('2026-12-15', '11:59', now),
    (error) => error.statusCode === 400,
  );
});

test('customers may cancel through the 10-hour cutoff, but not after it', () => {
  const order = { status: 'ACCEPTED', startDate: '2026-12-15', deliveryTime: '12:00' };
  const deadline = Date.parse('2026-12-15T02:00:00+05:30');

  assert.doesNotThrow(() => orderSchedule.assertCancellationWindow(order, deadline));
  assert.throws(
    () => orderSchedule.assertCancellationWindow(order, deadline + 1),
    (error) => error.statusCode === 409,
  );
});

test('legacy unaccepted orders remain cancellable; accepted orders need a schedule', () => {
  assert.doesNotThrow(() => orderSchedule.assertCancellationWindow({ status: 'PLACED' }, now));
  assert.throws(
    () => orderSchedule.assertCancellationWindow({ status: 'ACCEPTED' }, now),
    (error) => error.statusCode === 409,
  );
});

test('invalid delivery dates and times are rejected', () => {
  assert.throws(() => orderSchedule.deliveryTimestamp('2026-02-30', '12:00'), /Delivery date is invalid/);
  assert.throws(() => orderSchedule.deliveryTimestamp('2026-12-15', '24:00'), /Delivery time must be HH:mm/);
});
