const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const deliveryPin = require('../src/utils/deliveryPin');

const mockModule = (request, exports) => {
  const filename = require.resolve(request);
  require.cache[filename] = new Module(filename, module);
  require.cache[filename].filename = filename;
  require.cache[filename].loaded = true;
  require.cache[filename].exports = exports;
};

const loadOrderService = (order, pinRecord, onUpdate = () => {}, onAccept = () => {}, onNotify = () => {}) => {
  mockModule('../src/repositories', {
    userRepo: { getById: async () => null },
    menuRepo: {},
    orderRepo: {
      getById: async () => order,
      getDeliveryPin: async () => pinRecord,
      update: async (id, changes) => {
        onUpdate(changes);
        return { ...order, ...changes };
      },
      acceptWithDeliveryPin: async (id, changes, record) => {
        onAccept(id, changes, record);
        return { ...order, ...changes };
      },
    },
    subscriptionRepo: {
      getById: async () => null,
      find: async () => [],
      update: async () => null,
      ensureForOrder: async () => null,
    },
    subscriptionPauseRepo: {
      find: async () => [],
      update: async () => null,
    },
  });
  mockModule('../src/services/settings.service', {
    get: async () => ({ baseDeliveryMinutes: 25, trafficExtraMinutes: { NORMAL: 0 } }),
  });
  mockModule('../src/services/payment.service', {});
  mockModule('../src/services/notification.service', {
    notify: async (userId, payload) => onNotify(userId, payload),
    notifyAdmins: async () => {},
  });
  delete require.cache[require.resolve('../src/services/order.service')];
  return require('../src/services/order.service');
};

const outForDeliveryOrder = {
  id: 'order-1',
  orderNumber: 'MESS-1',
  customerId: 'customer-1',
  mavshiId: 'mavshi-1',
  deliveryBoyId: 'boy-1',
  status: 'OUT_FOR_DELIVERY',
  payment: { method: 'COD', status: 'PENDING' },
  pricing: { total: 250 },
  items: [],
};

test('delivery PINs are six-digit codes and verify without exposing the hash', () => {
  const pin = deliveryPin.generate();
  const hash = deliveryPin.hash(pin);
  const encrypted = deliveryPin.encrypt(pin);

  assert.match(pin, /^\d{6}$/);
  assert.equal(deliveryPin.verify(pin, hash), true);
  assert.equal(deliveryPin.verify('000000', hash), false);
  assert.equal(deliveryPin.verify('123', hash), false);
  assert.equal(deliveryPin.decrypt(encrypted), pin);
});

test('an incorrect delivery PIN cannot complete an order', async () => {
  let updateCalled = false;
  const service = loadOrderService(
    outForDeliveryOrder,
    { pinHash: deliveryPin.hash('123456') },
    () => { updateCalled = true; },
  );

  await assert.rejects(
    service.deliver({ id: 'boy-1' }, 'order-1', '654321'),
    (error) => error.statusCode === 400 && error.message === 'Invalid delivery PIN',
  );
  assert.equal(updateCalled, false);
});

test('the assigned delivery boy can complete an order with the customer PIN', async () => {
  let update;
  const service = loadOrderService(
    outForDeliveryOrder,
    { pinHash: deliveryPin.hash('123456') },
    (changes) => { update = changes; },
  );

  const result = await service.deliver({ id: 'boy-1' }, 'order-1', '123456');

  assert.equal(result.status, 'DELIVERED');
  assert.equal(update.status, 'DELIVERED');
  assert.equal(update.payment.status, 'PAID');
});

test('admin acceptance creates the PIN and sends it only in the customer notification', async () => {
  const placedOrder = { ...outForDeliveryOrder, status: 'PLACED' };
  let savedPin;
  let customerNotification;
  const service = loadOrderService(
    placedOrder,
    null,
    () => {},
    (id, changes, pinRecord) => { savedPin = pinRecord; },
    (userId, payload) => {
      if (userId === placedOrder.customerId) customerNotification = payload;
    },
  );

  const result = await service.adminAccept({ id: 'admin-1' }, placedOrder.id);
  const pin = customerNotification.data.deliveryPin;

  assert.equal(result.status, 'ACCEPTED');
  assert.match(pin, /^\d{6}$/);
  assert.equal(deliveryPin.verify(pin, savedPin.pinHash), true);
  assert.equal(deliveryPin.decrypt(savedPin), pin);
  assert.equal(customerNotification.data.orderId, placedOrder.id);
  assert.match(customerNotification.body, new RegExp(pin));
});

test('only the customer can retrieve the accepted order PIN', async () => {
  const order = { ...outForDeliveryOrder, customerId: 'customer-1' };
  const pin = '123456';
  const pinRecord = { ...deliveryPin.encrypt(pin), pinHash: deliveryPin.hash(pin) };
  const service = loadOrderService(order, pinRecord);

  const customerOrder = await service.getOrderFor({ id: 'customer-1', role: 'CUSTOMER' }, order.id);
  const deliveryOrder = await service.getOrderFor({ id: 'boy-1', role: 'DELIVERY' }, order.id);
  const adminOrder = await service.getOrderFor({ id: 'admin-1', role: 'ADMIN' }, order.id);

  assert.equal(customerOrder.deliveryPin, pin);
  assert.equal(Object.hasOwn(deliveryOrder, 'deliveryPin'), false);
  assert.equal(Object.hasOwn(adminOrder, 'deliveryPin'), false);

  const deliveredService = loadOrderService({ ...order, status: 'DELIVERED' }, pinRecord);
  const deliveredOrder = await deliveredService.getOrderFor({ id: 'customer-1', role: 'CUSTOMER' }, order.id);
  assert.equal(deliveredOrder.deliveryPin, null);
});

test('customers may cancel an accepted order before the scheduled cutoff', async () => {
  const acceptedOrder = {
    ...outForDeliveryOrder,
    status: 'ACCEPTED',
    startDate: '2099-01-01',
    deliveryTime: '12:00',
  };
  let update;
  const notifiedUsers = [];
  const service = loadOrderService(
    acceptedOrder,
    null,
    (changes) => { update = changes; },
    () => {},
    (userId) => { notifiedUsers.push(userId); },
  );

  const result = await service.cancelByCustomer({ id: 'customer-1' }, acceptedOrder.id, 'Plans changed');

  assert.equal(result.status, 'CANCELLED');
  assert.equal(update.status, 'CANCELLED');
  assert.ok(notifiedUsers.includes(acceptedOrder.mavshiId));
  assert.ok(notifiedUsers.includes(acceptedOrder.deliveryBoyId));
});
