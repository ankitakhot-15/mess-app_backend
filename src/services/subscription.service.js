// const { db } = require('../config/firebase');
// const {
//   orderRepo,
//   subscriptionRepo,
//   subscriptionPauseRepo,
// } = require('../repositories');
// const { notify, notifyAdmins } = require('./notification.service');
// const ApiError = require('../utils/ApiError');
// const {
//   ORDER_STATUS,
//   NOTIFICATION_TYPE,
//   SUBSCRIPTION_STATUS,
//   SUBSCRIPTION_PAUSE_STATUS,
// } = require('../constants');
// const { addDays, todayIST, now, paginate } = require('../utils/helpers');
// const { isRenewalWindow } = require('../utils/subscriptionDates');

// const eligibleOrder = (order) => (
//   [ORDER_STATUS.PLACED, ORDER_STATUS.ACCEPTED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY, ORDER_STATUS.OUT_FOR_DELIVERY, ORDER_STATUS.DELIVERED].includes(order.status) &&
//   (order.payment?.status === 'PAID' || order.payment?.method === 'COD')
// );

// const withRenewalAvailability = (subscription) => ({
//   ...subscription,
//   renewalAvailable: [SUBSCRIPTION_STATUS.ACTIVE, SUBSCRIPTION_STATUS.EXPIRED].includes(subscription.status) &&
//     !subscription.terminationReason &&
//     !subscription.renewedAt &&
//     isRenewalWindow(subscription.endDate, todayIST()),
// });

// exports.ensureForOrder = async (order) => {
//   if (!eligibleOrder(order)) return null;
//   const subscription = await subscriptionRepo.ensureForOrder(order);
//   if (order.renewalOfSubscriptionId) {
//     const renewed = await subscriptionRepo.markRenewed(
//       order.renewalOfSubscriptionId,
//       order.id,
//     );
//     if (renewed) {
//       const title = 'Subscription renewed';
//       const body = `${order.customerName || 'A customer'} renewed the ${order.plan} meal subscription for ${order.startDate} through ${order.endDate}.`;
//       const data = {
//         subscriptionId: renewed.id,
//         renewalSubscriptionId: order.id,
//         orderId: order.id,
//       };
//       await Promise.all([
//         notify(renewed.customerId, {
//           title,
//           body: `Your ${order.plan} meal subscription has been renewed through ${order.endDate}.`,
//           type: NOTIFICATION_TYPE.GENERAL,
//           data,
//         }),
//         notify(renewed.mavshiId, {
//           title,
//           body,
//           type: NOTIFICATION_TYPE.GENERAL,
//           data,
//         }),
//       ]);
//     }
//   }
//   return subscription;
// };

// exports.expireForOrder = async (orderId, terminationReason) => {
//   const subscription = await subscriptionRepo.getById(orderId);
//   if (!subscription) return;
//   await subscriptionRepo.update(subscription.id, {
//     status: SUBSCRIPTION_STATUS.EXPIRED,
//     terminationReason: terminationReason || 'ORDER_TERMINATED',
//   });
//   if (subscription.renewalOfSubscriptionId) {
//     const previousSubscription = await subscriptionRepo.getById(subscription.renewalOfSubscriptionId);
//     if (previousSubscription?.renewedByOrderId === orderId) {
//       await subscriptionRepo.update(previousSubscription.id, {
//         renewedAt: null,
//         renewedByOrderId: null,
//         renewalOrderId: null,
//         renewalRequestedAt: null,
//       });
//     }
//   }
//   const pauses = await subscriptionPauseRepo.find({ subscriptionId: subscription.id }, { limit: 100 });
//   await Promise.all(pauses
//     .filter((pause) => [SUBSCRIPTION_PAUSE_STATUS.SCHEDULED, SUBSCRIPTION_PAUSE_STATUS.ACTIVE].includes(pause.status))
//     .map((pause) => subscriptionPauseRepo.update(pause.id, { status: SUBSCRIPTION_PAUSE_STATUS.CANCELLED })));
// };

// exports.listForCustomer = async (customerId) => {
//   const orders = await orderRepo.find({ customerId }, { limit: 1000 });
//   const currentDate = todayIST();
//   await Promise.all(orders
//     .filter((order) => order.endDate >= currentDate && eligibleOrder(order))
//     .map((order) => exports.ensureForOrder(order)));
//   const subscriptions = await subscriptionRepo.find({ customerId }, { limit: 500 });
//   return subscriptions.map(withRenewalAvailability);
// };

// exports.getForCustomer = async (customerId, subscriptionId) => {
//   const subscription = await subscriptionRepo.getById(subscriptionId);
//   if (!subscription || subscription.customerId !== customerId) throw new ApiError(404, 'Subscription not found');
//   const pauses = await subscriptionPauseRepo.find({ subscriptionId }, { limit: 100, sort: 'pauseStartDate', order: 'asc' });
//   return { ...withRenewalAvailability(subscription), pauses };
// };

// exports.getForAdmin = async (subscriptionId) => {
//   let subscription = await subscriptionRepo.getById(subscriptionId);
//   if (!subscription) {
//     const order = await orderRepo.getById(subscriptionId);
//     if (order) subscription = await exports.ensureForOrder(order);
//   }
//   if (!subscription) throw new ApiError(404, 'Subscription not found');
//   const [order, pauses] = await Promise.all([
//     orderRepo.getById(subscription.orderId),
//     subscriptionPauseRepo.find({ subscriptionId }, { limit: 100, sort: 'pauseStartDate', order: 'asc' }),
//   ]);
//   return {
//     ...withRenewalAvailability(subscription),
//     order,
//     pauseHistory: pauses,
//     pauses,
//   };
// };

// exports.listForAdmin = async ({ status, plan, pincode, search, page, limit }) => {
//   const [subscriptions, orders] = await Promise.all([
//     subscriptionRepo.find({}, { limit: 1000 }),
//     orderRepo.find({}, { limit: 1000 }),
//   ]);
//   const ordersById = new Map(orders.map((order) => [order.id, order]));
//   let rows = subscriptions.map((subscription) => {
//     const order = ordersById.get(subscription.orderId) || {};
//     return {
//       ...order,
//       ...withRenewalAvailability(subscription),
//       id: subscription.id,
//       orderId: subscription.orderId,
//       subscriptionStatus: subscription.status,
//     };
//   });
//   if (status) rows = rows.filter((row) => row.status === status);
//   if (plan) rows = rows.filter((row) => row.plan === plan);
//   if (pincode) rows = rows.filter((row) => row.delivery?.pincode === pincode);
//   if (search) {
//     const query = search.toLowerCase();
//     rows = rows.filter((row) =>
//       [row.orderNumber, row.customerName, row.customerMobile, row.mavshiName]
//         .some((value) => String(value || '').toLowerCase().includes(query)));
//   }
//   const result = paginate(rows, page, limit);
//   return result;
// };

// exports.pauseOneDay = async (customerId, subscriptionId, pauseStartDate) => {
//   if (pauseStartDate <= todayIST()) {
//     throw new ApiError(400, 'Past and same-day pause dates are not allowed; choose tomorrow or later');
//   }

//   if (!(await subscriptionRepo.getById(subscriptionId))) {
//     const order = await orderRepo.getById(subscriptionId);
//     if (order?.customerId === customerId) await exports.ensureForOrder(order);
//   }
//   const result = await subscriptionRepo.requestOneDayPause(subscriptionId, customerId, pauseStartDate);
//   if (!result) throw new ApiError(404, 'Subscription not found');

//   const { subscription, pause } = result;
//   const order = await orderRepo.getById(subscription.orderId);
//   const title = 'Subscription pause scheduled';
//   const body = `Your subscription is paused for ${pause.pauseStartDate}.`;
//   const data = { subscriptionId, pauseId: pause.id, pauseStartDate: pause.pauseStartDate };
//   await Promise.all([
//     notify(customerId, { title, body, type: NOTIFICATION_TYPE.GENERAL, data }),
//     notify(subscription.mavshiId, {
//       title,
//       body: `${order?.customerName || 'A customer'} scheduled a one-day pause for ${pause.pauseStartDate}.`,
//       type: NOTIFICATION_TYPE.GENERAL,
//       data,
//     }),
//     notifyAdmins({
//       title,
//       body: `${order?.customerName || 'A customer'} scheduled a one-day subscription pause for ${pause.pauseStartDate}.`,
//       type: NOTIFICATION_TYPE.GENERAL,
//       data,
//     }),
//     ...(order?.deliveryBoyId ? [notify(order.deliveryBoyId, {
//       title,
//       body: `Delivery for this subscription is paused on ${pause.pauseStartDate}.`,
//       type: NOTIFICATION_TYPE.GENERAL,
//       data,
//     })] : []),
//   ]);
//   return { subscription, pause };
// };

// exports.assertDeliveryNotPaused = async (customerId, mavshiId, deliveryDate) => {
//   const subscriptions = (await subscriptionRepo.find({ customerId }, { limit: 1000 }))
//     .filter((subscription) => subscription.mavshiId === mavshiId);
//   for (const subscription of subscriptions) {
//     const pauses = await subscriptionPauseRepo.find(
//       { subscriptionId: subscription.id },
//       { limit: 100 },
//     );
//     if (pauses.some((pause) =>
//       [SUBSCRIPTION_PAUSE_STATUS.SCHEDULED, SUBSCRIPTION_PAUSE_STATUS.ACTIVE].includes(pause.status) &&
//       pause.pauseStartDate <= deliveryDate &&
//       pause.pauseEndDate >= deliveryDate
//     )) {
//       throw new ApiError(409, 'A delivery cannot be scheduled on a paused subscription date');
//     }
//   }
// };

// exports.notifyAssignedDeliveryBoy = async (order, deliveryBoyId) => {
//   const subscription = await subscriptionRepo.getById(order.id);
//   if (!subscription) return;
//   const pauses = await subscriptionPauseRepo.find(
//     { subscriptionId: subscription.id },
//     { limit: 100 },
//   );
//   const pause = pauses.find((item) =>
//     [SUBSCRIPTION_PAUSE_STATUS.SCHEDULED, SUBSCRIPTION_PAUSE_STATUS.ACTIVE].includes(item.status) &&
//     item.pauseStartDate <= order.startDate &&
//     item.pauseEndDate >= order.startDate
//   );
//   if (pause) {
//     await notify(deliveryBoyId, {
//       title: 'Subscription pause scheduled',
//       body: `Delivery for this subscription is paused on ${pause.pauseStartDate}.`,
//       type: NOTIFICATION_TYPE.GENERAL,
//       data: { subscriptionId: subscription.id, pauseId: pause.id, pauseStartDate: pause.pauseStartDate },
//     });
//   }
// };

// exports.assertOrderNotPaused = async (order) => {
//   await exports.assertDeliveryNotPaused(order.customerId, order.mavshiId, order.startDate);
// };

// async function processPause(pauseId, currentDate) {
//   const pauseRef = db.collection('subscription_pauses').doc(pauseId);
//   return db.runTransaction(async (transaction) => {
//     const pauseSnapshot = await transaction.get(pauseRef);
//     if (!pauseSnapshot.exists) return null;
//     const pause = pauseSnapshot.data();
//     if (![SUBSCRIPTION_PAUSE_STATUS.SCHEDULED, SUBSCRIPTION_PAUSE_STATUS.ACTIVE].includes(pause.status) || currentDate < pause.pauseStartDate) return null;

//     const subscriptionRef = subscriptionRepo.col.doc(pause.subscriptionId);
//     const subscriptionSnapshot = await transaction.get(subscriptionRef);
//     if (!subscriptionSnapshot.exists) return null;
//     const subscription = subscriptionSnapshot.data();
//     const timestamp = now();

//     if (currentDate <= pause.pauseEndDate) {
//       if (pause.status === SUBSCRIPTION_PAUSE_STATUS.SCHEDULED) {
//         transaction.update(pauseRef, { status: SUBSCRIPTION_PAUSE_STATUS.ACTIVE, updatedAt: timestamp });
//         transaction.update(subscriptionRef, { status: SUBSCRIPTION_STATUS.PAUSED, updatedAt: timestamp });
//       }
//       return null;
//     }

//     if (pause.extensionApplied) return null;
//     const endDate = addDays(subscription.endDate, pause.pausedDays);
//     const status = endDate >= currentDate ? SUBSCRIPTION_STATUS.ACTIVE : SUBSCRIPTION_STATUS.EXPIRED;
//     transaction.update(pauseRef, {
//       status: SUBSCRIPTION_PAUSE_STATUS.COMPLETED,
//       extensionApplied: true,
//       completedAt: timestamp,
//       updatedAt: timestamp,
//     });
//     transaction.update(subscriptionRef, {
//       endDate,
//       status,
//       totalPausedDays: (subscription.totalPausedDays || 0) + pause.pausedDays,
//       expiryReminderSentAt: null,
//       updatedAt: timestamp,
//     });
//     return { subscriptionId: pause.subscriptionId, customerId: subscription.customerId, endDate };
//   });
// }

// exports.processDuePauses = async () => {
//   const currentDate = todayIST();
//   const pauses = await subscriptionPauseRepo.find(
//     [['status', 'in', [SUBSCRIPTION_PAUSE_STATUS.SCHEDULED, SUBSCRIPTION_PAUSE_STATUS.ACTIVE]]],
//     { limit: 500, sort: 'pauseStartDate', order: 'asc' },
//   );
//   for (const pause of pauses) {
//     const completed = await processPause(pause.id, currentDate);
//     if (completed) {
//       await notify(completed.customerId, {
//         title: 'Subscription resumed',
//         body: `Your subscription has resumed. The new end date is ${completed.endDate}.`,
//         type: NOTIFICATION_TYPE.GENERAL,
//         data: { subscriptionId: completed.subscriptionId, endDate: completed.endDate },
//       });
//     }
//   }

//   const active = await subscriptionRepo.find({ status: SUBSCRIPTION_STATUS.ACTIVE }, { limit: 500 });
//   const expired = active.filter((subscription) => subscription.endDate < currentDate);
//   await Promise.all(expired.map((subscription) =>
//     subscriptionRepo.update(subscription.id, { status: SUBSCRIPTION_STATUS.EXPIRED })));

//   const alreadyExpired = await subscriptionRepo.find({ status: SUBSCRIPTION_STATUS.EXPIRED }, { limit: 500 });
//   const reminders = new Map([...active, ...alreadyExpired].map((subscription) => [subscription.id, subscription]));
//   const dueForReminder = [...reminders.values()].filter((subscription) =>
//     currentDate >= addDays(subscription.endDate, -3) &&
//     !subscription.terminationReason &&
//     !subscription.renewedAt
//   );
//   for (const candidate of dueForReminder) {
//     const order = await orderRepo.getById(candidate.orderId);
//     if (!order || [ORDER_STATUS.CANCELLED, ORDER_STATUS.REJECTED].includes(order.status)) continue;
//     const subscription = await subscriptionRepo.claimExpiryReminder(
//       candidate.id,
//       candidate.endDate,
//       currentDate,
//     );
//     if (!subscription) continue;

//     const daysUntilExpiry = Math.round(
//       (Date.parse(`${subscription.endDate}T00:00:00Z`) - Date.parse(`${currentDate}T00:00:00Z`)) /
//       (24 * 60 * 60 * 1000),
//     );
//     const title = daysUntilExpiry < 0
//       ? 'Subscription expired'
//       : 'Subscription expiry reminder';
//     const suffix = daysUntilExpiry < 0
//       ? `expired on ${subscription.endDate}`
//       : daysUntilExpiry === 0
//         ? `expires today (${subscription.endDate})`
//         : `expires in ${daysUntilExpiry} day(s) on ${subscription.endDate}`;
//     const data = {
//       subscriptionId: subscription.id,
//       expiryDate: subscription.endDate,
//       daysUntilExpiry,
//     };
//     const customerPayload = {
//       title,
//       body: `Your ${subscription.plan} meal subscription ${suffix}. Renew to continue.`,
//       type: NOTIFICATION_TYPE.GENERAL,
//       data,
//     };
//     const mavshiPayload = {
//       title,
//       body: `${order.customerName || 'A customer'}'s ${subscription.plan} meal subscription ${suffix}.`,
//       type: NOTIFICATION_TYPE.GENERAL,
//       data,
//     };
//     await Promise.all([
//       notify(subscription.customerId, customerPayload),
//       notify(subscription.mavshiId, mavshiPayload),
//       notifyAdmins(mavshiPayload),
//     ]);
//   }
// };

// exports.notifyPauseFailure = (error) => {
//   const logger = require('../utils/logger');
//   logger.error('Subscription pause maintenance failed', error);
// };
const { db } = require("../config/firebase");
const {
  orderRepo,
  subscriptionRepo,
  subscriptionPauseRepo,
} = require("../repositories");
const { notify, notifyAdmins } = require("./notification.service");
const ApiError = require("../utils/ApiError");
const {
  ORDER_STATUS,
  NOTIFICATION_TYPE,
  SUBSCRIPTION_STATUS,
  SUBSCRIPTION_PAUSE_STATUS,
} = require("../constants");
const { addDays, todayIST, now, paginate } = require("../utils/helpers");
const { isRenewalWindow } = require("../utils/subscriptionDates");
const deliveryPin = require("../utils/deliveryPin");

const eligibleOrder = (order) =>
  [
    ORDER_STATUS.PLACED,
    ORDER_STATUS.ACCEPTED,
    ORDER_STATUS.PREPARING,
    ORDER_STATUS.READY,
    ORDER_STATUS.OUT_FOR_DELIVERY,
    ORDER_STATUS.DELIVERED,
  ].includes(order.status) &&
  (order.payment?.status === "PAID" || order.payment?.method === "COD");

const withRenewalAvailability = (subscription) => ({
  ...subscription,
  renewalAvailable:
    [SUBSCRIPTION_STATUS.ACTIVE, SUBSCRIPTION_STATUS.EXPIRED].includes(
      subscription.status,
    ) &&
    !subscription.terminationReason &&
    !subscription.renewedAt &&
    isRenewalWindow(subscription.endDate, todayIST()),
});

// the customer needs the PIN for every subscription delivery, not only the first day
const withDeliveryPin = async (subscription) => {
  if (subscription.status === SUBSCRIPTION_STATUS.EXPIRED) return subscription;
  const record = await orderRepo.getDeliveryPin(subscription.orderId);
  return {
    ...subscription,
    deliveryPin: record?.ciphertext ? deliveryPin.decrypt(record) : null,
  };
};

exports.ensureForOrder = async (order) => {
  if (!eligibleOrder(order)) return null;
  const subscription = await subscriptionRepo.ensureForOrder(order);
  if (order.renewalOfSubscriptionId) {
    const renewed = await subscriptionRepo.markRenewed(
      order.renewalOfSubscriptionId,
      order.id,
    );
    if (renewed) {
      const title = "Subscription renewed";
      const body = `${order.customerName || "A customer"} renewed the ${order.plan} meal subscription for ${order.startDate} through ${order.endDate}.`;
      const data = {
        subscriptionId: renewed.id,
        renewalSubscriptionId: order.id,
        orderId: order.id,
      };
      await Promise.all([
        notify(renewed.customerId, {
          title,
          body: `Your ${order.plan} meal subscription has been renewed through ${order.endDate}.`,
          type: NOTIFICATION_TYPE.GENERAL,
          data,
        }),
        notify(renewed.mavshiId, {
          title,
          body,
          type: NOTIFICATION_TYPE.GENERAL,
          data,
        }),
      ]);
    }
  }
  return subscription;
};

exports.expireForOrder = async (orderId, terminationReason) => {
  const subscription = await subscriptionRepo.getById(orderId);
  if (!subscription) return;
  await subscriptionRepo.update(subscription.id, {
    status: SUBSCRIPTION_STATUS.EXPIRED,
    terminationReason: terminationReason || "ORDER_TERMINATED",
  });
  if (subscription.renewalOfSubscriptionId) {
    const previousSubscription = await subscriptionRepo.getById(
      subscription.renewalOfSubscriptionId,
    );
    if (previousSubscription?.renewedByOrderId === orderId) {
      await subscriptionRepo.update(previousSubscription.id, {
        renewedAt: null,
        renewedByOrderId: null,
        renewalOrderId: null,
        renewalRequestedAt: null,
      });
    }
  }
  const pauses = await subscriptionPauseRepo.find(
    { subscriptionId: subscription.id },
    { limit: 100 },
  );
  await Promise.all(
    pauses
      .filter((pause) =>
        [
          SUBSCRIPTION_PAUSE_STATUS.SCHEDULED,
          SUBSCRIPTION_PAUSE_STATUS.ACTIVE,
        ].includes(pause.status),
      )
      .map((pause) =>
        subscriptionPauseRepo.update(pause.id, {
          status: SUBSCRIPTION_PAUSE_STATUS.CANCELLED,
        }),
      ),
  );
};

exports.listForCustomer = async (customerId) => {
  const orders = await orderRepo.find({ customerId }, { limit: 1000 });
  const currentDate = todayIST();
  await Promise.all(
    orders
      .filter((order) => order.endDate >= currentDate && eligibleOrder(order))
      .map((order) => exports.ensureForOrder(order)),
  );
  const subscriptions = await subscriptionRepo.find(
    { customerId },
    { limit: 500 },
  );
  return Promise.all(
    subscriptions.map((s) => withDeliveryPin(withRenewalAvailability(s))),
  );
};

exports.getForCustomer = async (customerId, subscriptionId) => {
  const subscription = await subscriptionRepo.getById(subscriptionId);
  if (!subscription || subscription.customerId !== customerId)
    throw new ApiError(404, "Subscription not found");
  const pauses = await subscriptionPauseRepo.find(
    { subscriptionId },
    { limit: 100, sort: "pauseStartDate", order: "asc" },
  );
  return withDeliveryPin({ ...withRenewalAvailability(subscription), pauses });
};

exports.getForAdmin = async (subscriptionId) => {
  let subscription = await subscriptionRepo.getById(subscriptionId);
  if (!subscription) {
    const order = await orderRepo.getById(subscriptionId);
    if (order) subscription = await exports.ensureForOrder(order);
  }
  if (!subscription) throw new ApiError(404, "Subscription not found");
  const [order, pauses] = await Promise.all([
    orderRepo.getById(subscription.orderId),
    subscriptionPauseRepo.find(
      { subscriptionId },
      { limit: 100, sort: "pauseStartDate", order: "asc" },
    ),
  ]);
  return {
    ...withRenewalAvailability(subscription),
    order,
    pauseHistory: pauses,
    pauses,
  };
};

exports.listForAdmin = async ({
  status,
  plan,
  pincode,
  search,
  page,
  limit,
}) => {
  const [subscriptions, orders] = await Promise.all([
    subscriptionRepo.find({}, { limit: 1000 }),
    orderRepo.find({}, { limit: 1000 }),
  ]);
  const ordersById = new Map(orders.map((order) => [order.id, order]));
  let rows = subscriptions.map((subscription) => {
    const order = ordersById.get(subscription.orderId) || {};
    return {
      ...order,
      ...withRenewalAvailability(subscription),
      id: subscription.id,
      orderId: subscription.orderId,
      subscriptionStatus: subscription.status,
    };
  });
  if (status) rows = rows.filter((row) => row.status === status);
  if (plan) rows = rows.filter((row) => row.plan === plan);
  if (pincode) rows = rows.filter((row) => row.delivery?.pincode === pincode);
  if (search) {
    const query = search.toLowerCase();
    rows = rows.filter((row) =>
      [
        row.orderNumber,
        row.customerName,
        row.customerMobile,
        row.mavshiName,
      ].some((value) =>
        String(value || "")
          .toLowerCase()
          .includes(query),
      ),
    );
  }
  const result = paginate(rows, page, limit);
  return result;
};

exports.pauseOneDay = async (customerId, subscriptionId, pauseStartDate) => {
  if (pauseStartDate <= todayIST()) {
    throw new ApiError(
      400,
      "Past and same-day pause dates are not allowed; choose tomorrow or later",
    );
  }

  if (!(await subscriptionRepo.getById(subscriptionId))) {
    const order = await orderRepo.getById(subscriptionId);
    if (order?.customerId === customerId) await exports.ensureForOrder(order);
  }
  const result = await subscriptionRepo.requestOneDayPause(
    subscriptionId,
    customerId,
    pauseStartDate,
  );
  if (!result) throw new ApiError(404, "Subscription not found");

  const { subscription, pause } = result;
  const order = await orderRepo.getById(subscription.orderId);
  const title = "Subscription pause scheduled";
  const body = `Your subscription is paused for ${pause.pauseStartDate}.`;
  const data = {
    subscriptionId,
    pauseId: pause.id,
    pauseStartDate: pause.pauseStartDate,
  };
  await Promise.all([
    notify(customerId, { title, body, type: NOTIFICATION_TYPE.GENERAL, data }),
    notify(subscription.mavshiId, {
      title,
      body: `${order?.customerName || "A customer"} scheduled a one-day pause for ${pause.pauseStartDate}.`,
      type: NOTIFICATION_TYPE.GENERAL,
      data,
    }),
    notifyAdmins({
      title,
      body: `${order?.customerName || "A customer"} scheduled a one-day subscription pause for ${pause.pauseStartDate}.`,
      type: NOTIFICATION_TYPE.GENERAL,
      data,
    }),
    ...(order?.deliveryBoyId
      ? [
          notify(order.deliveryBoyId, {
            title,
            body: `Delivery for this subscription is paused on ${pause.pauseStartDate}.`,
            type: NOTIFICATION_TYPE.GENERAL,
            data,
          }),
        ]
      : []),
  ]);
  return { subscription, pause };
};

exports.assertDeliveryNotPaused = async (
  customerId,
  mavshiId,
  deliveryDate,
) => {
  const subscriptions = (
    await subscriptionRepo.find({ customerId }, { limit: 1000 })
  ).filter((subscription) => subscription.mavshiId === mavshiId);
  for (const subscription of subscriptions) {
    const pauses = await subscriptionPauseRepo.find(
      { subscriptionId: subscription.id },
      { limit: 100 },
    );
    if (
      pauses.some(
        (pause) =>
          [
            SUBSCRIPTION_PAUSE_STATUS.SCHEDULED,
            SUBSCRIPTION_PAUSE_STATUS.ACTIVE,
          ].includes(pause.status) &&
          pause.pauseStartDate <= deliveryDate &&
          pause.pauseEndDate >= deliveryDate,
      )
    ) {
      throw new ApiError(
        409,
        "A delivery cannot be scheduled on a paused subscription date",
      );
    }
  }
};

exports.notifyAssignedDeliveryBoy = async (order, deliveryBoyId) => {
  const subscription = await subscriptionRepo.getById(order.id);
  if (!subscription) return;
  const pauses = await subscriptionPauseRepo.find(
    { subscriptionId: subscription.id },
    { limit: 100 },
  );
  const pause = pauses.find(
    (item) =>
      [
        SUBSCRIPTION_PAUSE_STATUS.SCHEDULED,
        SUBSCRIPTION_PAUSE_STATUS.ACTIVE,
      ].includes(item.status) &&
      item.pauseStartDate <= order.startDate &&
      item.pauseEndDate >= order.startDate,
  );
  if (pause) {
    await notify(deliveryBoyId, {
      title: "Subscription pause scheduled",
      body: `Delivery for this subscription is paused on ${pause.pauseStartDate}.`,
      type: NOTIFICATION_TYPE.GENERAL,
      data: {
        subscriptionId: subscription.id,
        pauseId: pause.id,
        pauseStartDate: pause.pauseStartDate,
      },
    });
  }
};

// checks today, so a past pause does not block the order forever
exports.assertOrderNotPaused = async (order) => {
  await exports.assertDeliveryNotPaused(
    order.customerId,
    order.mavshiId,
    todayIST(),
  );
};

async function processPause(pauseId, currentDate) {
  const pauseRef = db.collection("subscription_pauses").doc(pauseId);
  return db.runTransaction(async (transaction) => {
    const pauseSnapshot = await transaction.get(pauseRef);
    if (!pauseSnapshot.exists) return null;
    const pause = pauseSnapshot.data();
    if (
      ![
        SUBSCRIPTION_PAUSE_STATUS.SCHEDULED,
        SUBSCRIPTION_PAUSE_STATUS.ACTIVE,
      ].includes(pause.status) ||
      currentDate < pause.pauseStartDate
    )
      return null;

    const subscriptionRef = subscriptionRepo.col.doc(pause.subscriptionId);
    const subscriptionSnapshot = await transaction.get(subscriptionRef);
    if (!subscriptionSnapshot.exists) return null;
    const subscription = subscriptionSnapshot.data();
    const timestamp = now();

    if (currentDate <= pause.pauseEndDate) {
      if (pause.status === SUBSCRIPTION_PAUSE_STATUS.SCHEDULED) {
        transaction.update(pauseRef, {
          status: SUBSCRIPTION_PAUSE_STATUS.ACTIVE,
          updatedAt: timestamp,
        });
        transaction.update(subscriptionRef, {
          status: SUBSCRIPTION_STATUS.PAUSED,
          updatedAt: timestamp,
        });
      }
      return null;
    }

    if (pause.extensionApplied) return null;
    const endDate = addDays(subscription.endDate, pause.pausedDays);
    const status =
      endDate >= currentDate
        ? SUBSCRIPTION_STATUS.ACTIVE
        : SUBSCRIPTION_STATUS.EXPIRED;
    transaction.update(pauseRef, {
      status: SUBSCRIPTION_PAUSE_STATUS.COMPLETED,
      extensionApplied: true,
      completedAt: timestamp,
      updatedAt: timestamp,
    });
    transaction.update(subscriptionRef, {
      endDate,
      status,
      totalPausedDays: (subscription.totalPausedDays || 0) + pause.pausedDays,
      expiryReminderSentAt: null,
      updatedAt: timestamp,
    });
    return {
      subscriptionId: pause.subscriptionId,
      customerId: subscription.customerId,
      endDate,
    };
  });
}

exports.processDuePauses = async () => {
  const currentDate = todayIST();
  const pauses = await subscriptionPauseRepo.find(
    [
      [
        "status",
        "in",
        [SUBSCRIPTION_PAUSE_STATUS.SCHEDULED, SUBSCRIPTION_PAUSE_STATUS.ACTIVE],
      ],
    ],
    { limit: 500, sort: "pauseStartDate", order: "asc" },
  );
  for (const pause of pauses) {
    const completed = await processPause(pause.id, currentDate);
    if (completed) {
      await notify(completed.customerId, {
        title: "Subscription resumed",
        body: `Your subscription has resumed. The new end date is ${completed.endDate}.`,
        type: NOTIFICATION_TYPE.GENERAL,
        data: {
          subscriptionId: completed.subscriptionId,
          endDate: completed.endDate,
        },
      });
    }
  }

  const active = await subscriptionRepo.find(
    { status: SUBSCRIPTION_STATUS.ACTIVE },
    { limit: 500 },
  );
  const expired = active.filter(
    (subscription) => subscription.endDate < currentDate,
  );
  await Promise.all(
    expired.map((subscription) =>
      subscriptionRepo.update(subscription.id, {
        status: SUBSCRIPTION_STATUS.EXPIRED,
      }),
    ),
  );

  const alreadyExpired = await subscriptionRepo.find(
    { status: SUBSCRIPTION_STATUS.EXPIRED },
    { limit: 500 },
  );
  const reminders = new Map(
    [...active, ...alreadyExpired].map((subscription) => [
      subscription.id,
      subscription,
    ]),
  );
  const dueForReminder = [...reminders.values()].filter(
    (subscription) =>
      currentDate >= addDays(subscription.endDate, -3) &&
      !subscription.terminationReason &&
      !subscription.renewedAt,
  );
  for (const candidate of dueForReminder) {
    const order = await orderRepo.getById(candidate.orderId);
    if (
      !order ||
      [ORDER_STATUS.CANCELLED, ORDER_STATUS.REJECTED].includes(order.status)
    )
      continue;
    const subscription = await subscriptionRepo.claimExpiryReminder(
      candidate.id,
      candidate.endDate,
      currentDate,
    );
    if (!subscription) continue;

    const daysUntilExpiry = Math.round(
      (Date.parse(`${subscription.endDate}T00:00:00Z`) -
        Date.parse(`${currentDate}T00:00:00Z`)) /
        (24 * 60 * 60 * 1000),
    );
    const title =
      daysUntilExpiry < 0
        ? "Subscription expired"
        : "Subscription expiry reminder";
    const suffix =
      daysUntilExpiry < 0
        ? `expired on ${subscription.endDate}`
        : daysUntilExpiry === 0
          ? `expires today (${subscription.endDate})`
          : `expires in ${daysUntilExpiry} day(s) on ${subscription.endDate}`;
    const data = {
      subscriptionId: subscription.id,
      expiryDate: subscription.endDate,
      daysUntilExpiry,
    };
    const customerPayload = {
      title,
      body: `Your ${subscription.plan} meal subscription ${suffix}. Renew to continue.`,
      type: NOTIFICATION_TYPE.GENERAL,
      data,
    };
    const mavshiPayload = {
      title,
      body: `${order.customerName || "A customer"}'s ${subscription.plan} meal subscription ${suffix}.`,
      type: NOTIFICATION_TYPE.GENERAL,
      data,
    };
    await Promise.all([
      notify(subscription.customerId, customerPayload),
      notify(subscription.mavshiId, mavshiPayload),
      notifyAdmins(mavshiPayload),
    ]);
  }
};

exports.notifyPauseFailure = (error) => {
  const logger = require("../utils/logger");
  logger.error("Subscription pause maintenance failed", error);
};
