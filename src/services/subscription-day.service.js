const { db } = require("../config/firebase");
const {
  orderRepo,
  subscriptionRepo,
  subscriptionPauseRepo,
} = require("../repositories");
const { notify } = require("./notification.service");
const ApiError = require("../utils/ApiError");
const deliveryPin = require("../utils/deliveryPin");
const { now, todayIST } = require("../utils/helpers");
const {
  ROLES,
  ORDER_STATUS: S,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  NOTIFICATION_TYPE,
} = require("../constants");

const CONFIRMED = [
  S.ACCEPTED,
  S.PREPARING,
  S.READY,
  S.OUT_FOR_DELIVERY,
  S.DELIVERED,
];
const deliveries = () => db.collection("subscription_deliveries");

async function dayRow(subscription, order, date) {
  if (
    !subscription ||
    !order ||
    !CONFIRMED.includes(order.status) ||
    subscription.terminationReason
  )
    return null;
  if (date < subscription.startDate || date > subscription.endDate) return null;
  const pauses = await subscriptionPauseRepo.find(
    { subscriptionId: subscription.id },
    { limit: 100 },
  );
  const paused = pauses.some(
    (p) =>
      p.status !== "CANCELLED" &&
      p.pauseStartDate <= date &&
      p.pauseEndDate >= date,
  );
  const record = await deliveries().doc(`${subscription.id}_${date}`).get();
  const delivered =
    record.exists || (date === order.startDate && order.status === S.DELIVERED);
  const collectCash =
    order.payment.method === PAYMENT_METHOD.COD &&
    order.payment.status !== PAYMENT_STATUS.PAID;
  return {
    subscriptionId: subscription.id,
    orderNumber: order.orderNumber,
    date,
    plan: subscription.plan,
    startDate: subscription.startDate,
    endDate: subscription.endDate,
    dayStatus: paused ? "PAUSED" : delivered ? "DELIVERED" : "PENDING",
    // the first day goes through the normal order pickup / deliver flow
    canDeliver:
      !paused && !delivered && date === todayIST() && date !== order.startDate,
    upcomingPauses: pauses
      .filter((p) => p.status === "SCHEDULED")
      .map((p) => p.pauseStartDate)
      .sort(),
    customerName: order.customerName,
    customerMobile: order.customerMobile,
    address: order.delivery?.address,
    areaName: order.delivery?.areaName,
    deliveryTime: order.deliveryTime,
    items: order.items.map(({ name, quantity }) => ({ name, quantity })),
    cashToCollect: collectCash ? order.pricing.total : 0,
    deliveryBoyName: order.deliveryBoy?.name || null,
  };
}

exports.listForDay = async (user, date = todayIST()) => {
  let pairs;
  if (user.role === ROLES.MAVSHI) {
    const subs = await subscriptionRepo.find(
      { mavshiId: user.id },
      { limit: 500 },
    );
    pairs = await Promise.all(
      subs.map(async (s) => [s, await orderRepo.getById(s.orderId)]),
    );
  } else {
    // the assignment lives on the order, not on the subscription
    const orders = await orderRepo.find(
      { deliveryBoyId: user.id },
      { limit: 500 },
    );
    pairs = await Promise.all(
      orders.map(async (o) => [await subscriptionRepo.getById(o.id), o]),
    );
  }
  const rows = (
    await Promise.all(pairs.map(([s, o]) => dayRow(s, o, date)))
  ).filter(Boolean);
  return rows.sort((a, b) =>
    String(a.deliveryTime).localeCompare(String(b.deliveryTime)),
  );
};

exports.deliverToday = async (boy, subscriptionId, pin) => {
  const order = await orderRepo.getById(subscriptionId);
  if (!order || order.deliveryBoyId !== boy.id)
    throw new ApiError(404, "Subscription not found");
  const date = todayIST();
  const row = await dayRow(
    await subscriptionRepo.getById(subscriptionId),
    order,
    date,
  );
  if (!row?.canDeliver)
    throw new ApiError(
      409,
      "Today's meal cannot be marked delivered (paused, already delivered, first day or not active)",
    );
  const pinRecord = await orderRepo.getDeliveryPin(order.id);
  if (!pinRecord?.pinHash || !deliveryPin.verify(pin, pinRecord.pinHash))
    throw new ApiError(400, "Invalid delivery PIN");

  // create() fails if the document exists, so one delivery per day
  try {
    await deliveries().doc(`${subscriptionId}_${date}`).create({
      subscriptionId,
      date,
      deliveryBoyId: boy.id,
      mavshiId: order.mavshiId,
      customerId: order.customerId,
      deliveredAt: now(),
    });
  } catch (error) {
    if (error.code === 6) throw new ApiError(409, "Already delivered today");
    throw error;
  }
  if (row.cashToCollect) {
    await orderRepo.update(order.id, {
      payment: {
        ...order.payment,
        status: PAYMENT_STATUS.PAID,
        paidAt: now(),
        collectedBy: boy.id,
      },
    });
  }
  const data = { subscriptionId, date };
  await Promise.all([
    notify(order.customerId, {
      title: "Delivered",
      body: `Today's meal for ${order.orderNumber} is delivered.`,
      type: NOTIFICATION_TYPE.DELIVERY,
      data,
    }),
    notify(order.mavshiId, {
      title: "Subscription meal delivered",
      body: `${order.orderNumber} (${date})`,
      type: NOTIFICATION_TYPE.DELIVERY,
      data,
    }),
  ]);
  return { ...row, dayStatus: "DELIVERED", canDeliver: false };
};
// today's paused subscriptions in the delivery partner's pincode
exports.listPausedToday = async (boy) => {
  const pauses = await subscriptionPauseRepo.find(
    { pauseStartDate: todayIST() },
    { limit: 500 },
  );
  const rows = await Promise.all(
    pauses
      .filter((p) => p.status !== "CANCELLED")
      .map(async (pause) => {
        const subscription = await subscriptionRepo.getById(
          pause.subscriptionId,
        );
        const order =
          subscription && (await orderRepo.getById(subscription.orderId));
        if (
          !order ||
          !CONFIRMED.includes(order.status) ||
          order.delivery?.pincode !== boy.pincode
        )
          return null;
        return {
          subscriptionId: subscription.id,
          customerName: order.customerName,
          address: order.delivery.address,
          areaName: order.delivery.areaName,
          pauseDate: pause.pauseStartDate,
        };
      }),
  );
  return rows.filter(Boolean);
};
