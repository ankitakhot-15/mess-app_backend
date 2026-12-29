const env = require("../config/env");
const ApiError = require("../utils/ApiError");
const {
  userRepo,
  menuRepo,
  orderRepo,
  subscriptionRepo,
} = require("../repositories");
const settingsService = require("./settings.service");
const paymentService = require("./payment.service");
const { notify, notifyAdmins } = require("./notification.service");
const {
  ROLES,
  USER_STATUS,
  ORDER_STATUS: S,
  PAYMENT_METHOD: PM,
  PAYMENT_STATUS: PS,
  PLAN_DAYS,
  TRAFFIC,
  NOTIFICATION_TYPE: NT,
} = require("../constants");
const {
  now,
  addDays,
  todayIST,
  round2,
  planPrice,
  orderNumber,
} = require("../utils/helpers");
const deliveryPin = require("../utils/deliveryPin");
const orderSchedule = require("../utils/orderSchedule");
const { endDateForPlan } = require("../utils/subscriptionDates");
const subscriptionService = require("./subscription.service");

const ACTIVE_FOR_DELIVERY = [
  S.ACCEPTED,
  S.PREPARING,
  S.READY,
  S.OUT_FOR_DELIVERY,
];

// ---------- helpers ----------
const timeline = (order, status, note) => [
  ...(order.timeline || []),
  { status, note: note || null, at: now() },
];
const setStatus = (order, status, extra = {}, note) =>
  orderRepo.update(order.id, {
    status,
    timeline: timeline(order, status, note),
    ...extra,
  });

const getOrder = async (id) => {
  const o = await orderRepo.getById(id);
  if (!o) throw new ApiError(404, "Order not found");
  return o;
};
const expectStatus = (order, allowed, action) => {
  if (!allowed.includes(order.status))
    throw new ApiError(
      409,
      `Cannot ${action} an order that is ${order.status}`,
    );
};

exports.getOrderFor = async (user, id) => {
  const o = await getOrder(id);
  const allowed =
    user.role === ROLES.ADMIN ||
    (user.role === ROLES.CUSTOMER && o.customerId === user.id) ||
    (user.role === ROLES.MAVSHI && o.mavshiId === user.id) ||
    (user.role === ROLES.DELIVERY && o.deliveryBoyId === user.id);
  if (!allowed) throw new ApiError(404, "Order not found");
  if (user.role === ROLES.CUSTOMER && o.customerId === user.id) {
    let customerPin = null;
    if (ACTIVE_FOR_DELIVERY.includes(o.status)) {
      const pinRecord = await orderRepo.getDeliveryPin(id);
      if (pinRecord?.ciphertext) customerPin = deliveryPin.decrypt(pinRecord);
    }
    return { ...o, deliveryPin: customerPin };
  }
  return o;
};

const buildEta = (settings, level = TRAFFIC.NORMAL, note = null) => {
  const extra = settings.trafficExtraMinutes[level] || 0;
  const minutes = settings.baseDeliveryMinutes + extra;
  const message =
    level === TRAFFIC.NORMAL
      ? `Your order is accepted. It will be delivered in about ${minutes} min.`
      : `Because of ${level.toLowerCase()} traffic, your order will take about ${minutes} min.`;
  return {
    baseMinutes: settings.baseDeliveryMinutes,
    extraMinutes: extra,
    estimatedMinutes: minutes,
    trafficLevel: level,
    trafficNote: note,
    message,
    updatedAt: now(),
  };
};

async function refundIfPaid(order, reason) {
  if (order.payment.method !== PM.ONLINE || order.payment.status !== PS.PAID)
    return order.payment;
  const r = await paymentService.refund(
    order.payment.razorpayPaymentId,
    order.pricing.total,
    { orderId: order.id, reason },
  );
  return {
    ...order.payment,
    status: PS.REFUNDED,
    refund: {
      id: r.id,
      status: r.status,
      amount: round2(r.amount / 100),
      reason,
      at: now(),
    },
  };
}

// ---------- customer: quote & create ----------
async function buildQuote(customer, body) {
  const mavshi = await userRepo.getById(body.mavshiId);
  if (
    !mavshi ||
    mavshi.role !== ROLES.MAVSHI ||
    mavshi.status !== USER_STATUS.ACTIVE
  )
    throw new ApiError(404, "This mess is not available");

  const delivery = { ...(body.delivery || {}) };
  delivery.address = delivery.address || customer.address;
  delivery.pincode = delivery.pincode || customer.pincode;
  delivery.areaName = delivery.areaName || customer.areaName || null;
  if (delivery.pincode !== mavshi.pincode)
    throw new ApiError(400, "This mess does not deliver to your pincode");

  const startDate = body.startDate;
  orderSchedule.assertAdvanceBooking(startDate, body.deliveryTime);
  await subscriptionService.assertDeliveryNotPaused(
    customer.id,
    mavshi.id,
    startDate,
  );

  const menu = await menuRepo.find(
    { mavshiId: mavshi.id, available: true },
    { limit: 500 },
  );
  const byId = new Map(menu.map((m) => [m.id, m]));
  const items = body.items.map((i) => {
    const m = byId.get(i.menuItemId);
    if (!m)
      throw new ApiError(400, `Menu item ${i.menuItemId} is not available`);
    const unitPrice = planPrice(m, body.plan);
    return {
      menuItemId: m.id,
      name: m.name,
      mealType: m.mealType,
      quantity: i.quantity,
      unitPrice,
      lineTotal: round2(unitPrice * i.quantity),
    };
  });

  const settings = await settingsService.get();
  const subtotal = round2(items.reduce((s, i) => s + i.lineTotal, 0));
  const deliveryCharge = settings.deliveryCharge;
  return {
    mavshi,
    items,
    plan: body.plan,
    startDate,
    deliveryTime: body.deliveryTime,
    endDate: endDateForPlan(startDate, body.plan),
    delivery,
    pricing: {
      subtotal,
      deliveryCharge,
      total: round2(subtotal + deliveryCharge),
    },
  };
}

exports.preview = async (customer, body) => {
  const q = await buildQuote(customer, body);
  const { mavshi, ...rest } = q;
  return { ...rest, mavshiName: mavshi.profile?.messName || mavshi.fullName };
};

exports.create = async (
  customer,
  body,
  id = orderRepo.newId(),
  renewalOfSubscriptionId = null,
) => {
  const q = await buildQuote(customer, body);
  const online = body.paymentMethod === PM.ONLINE;

  let rp = null;
  if (online)
    rp = await paymentService.createOrder({
      amount: q.pricing.total,
      receipt: id,
      notes: { orderId: id },
    });

  const order = await orderRepo.create(
    {
      orderNumber: orderNumber(),
      customerId: customer.id,
      customerName: customer.fullName,
      customerMobile: customer.mobile,
      renewalOfSubscriptionId,
      mavshiId: q.mavshi.id,
      mavshiName: q.mavshi.profile?.messName || q.mavshi.fullName,
      plan: q.plan,
      startDate: q.startDate,
      endDate: q.endDate,
      items: q.items,
      pricing: q.pricing,
      delivery: q.delivery,
      deliveryTime: q.deliveryTime,
      notes: body.notes || null,
      status: online ? S.PAYMENT_PENDING : S.PLACED,
      payment: {
        method: body.paymentMethod,
        status: PS.PENDING,
        razorpayOrderId: rp ? rp.id : null,
        razorpayPaymentId: null,
        paidAt: null,
        refund: null,
      },
      deliveryBoyId: null,
      deliveryBoy: null,
      eta: null,
      rejectionReason: null,
      timeline: [
        {
          status: online ? S.PAYMENT_PENDING : S.PLACED,
          note: null,
          at: now(),
        },
      ],
    },
    id,
  );

  if (!online) await subscriptionService.ensureForOrder(order);
  if (!online) await announceNewOrder(order);
  return {
    order,
    razorpay: rp
      ? {
          keyId: env.razorpay.keyId,
          orderId: rp.id,
          amount: rp.amount,
          currency: rp.currency,
        }
      : null,
  };
};

exports.renewSubscription = async (customer, subscriptionId, options = {}) => {
  const subscription = await subscriptionRepo.getById(subscriptionId);
  if (!subscription || subscription.customerId !== customer.id) {
    throw new ApiError(404, "Subscription not found");
  }
  const originalOrder = await getOrder(subscription.orderId);
  if ([S.CANCELLED, S.REJECTED].includes(originalOrder.status)) {
    throw new ApiError(
      409,
      "A cancelled or rejected subscription cannot be renewed",
    );
  }
  const plan = options.plan || subscription.plan;
  if (!Object.hasOwn(PLAN_DAYS, plan))
    throw new ApiError(400, "Unsupported subscription plan");

  const renewalOrderId = orderRepo.newId();
  const reservation = await subscriptionRepo.claimRenewal(
    subscription.id,
    customer.id,
    todayIST(),
    renewalOrderId,
  );
  if (!reservation) throw new ApiError(404, "Subscription not found");

  if (reservation.existingOrder) {
    const order = reservation.existingOrder;
    const razorpay =
      order.payment?.method === PM.ONLINE &&
      order.payment?.status === PS.PENDING &&
      order.payment?.razorpayOrderId
        ? {
            keyId: env.razorpay.keyId,
            orderId: order.payment.razorpayOrderId,
            amount: Math.round(order.pricing.total * 100),
            currency: "INR",
          }
        : null;
    return { order, razorpay };
  }

  try {
    let renewalStartDate = addDays(subscription.endDate, 1);
    if (renewalStartDate < todayIST()) renewalStartDate = todayIST();
    while (
      orderSchedule.deliveryTimestamp(
        renewalStartDate,
        originalOrder.deliveryTime,
      ) -
        Date.now() <
      24 * 60 * 60 * 1000
    ) {
      renewalStartDate = addDays(renewalStartDate, 1);
    }

    const renewalBody = {
      mavshiId: originalOrder.mavshiId,
      plan,
      items: originalOrder.items.map(({ menuItemId, quantity }) => ({
        menuItemId,
        quantity,
      })),
      startDate: renewalStartDate,
      deliveryTime: originalOrder.deliveryTime,
      delivery: originalOrder.delivery,
      paymentMethod: options.paymentMethod || PM.ONLINE,
      notes: `Renewal of ${originalOrder.orderNumber}`,
    };
    return await exports.create(
      customer,
      renewalBody,
      renewalOrderId,
      subscription.id,
    );
  } catch (error) {
    await subscriptionRepo.releaseRenewal(subscription.id, renewalOrderId);
    throw error;
  }
};

exports.adminRenewSubscription = async (subscriptionId, options = {}) => {
  const subscription = await subscriptionRepo.getById(subscriptionId);
  if (!subscription) throw new ApiError(404, "Subscription not found");
  const customer = await userRepo.getById(subscription.customerId);
  if (!customer || customer.role !== ROLES.CUSTOMER)
    throw new ApiError(404, "Customer not found");
  return exports.renewSubscription(customer, subscriptionId, options);
};

const announceNewOrder = (order) =>
  notifyAdmins({
    title: "New order",
    body: `${order.orderNumber} from ${order.customerName} - ₹${order.pricing.total}`,
    type: NT.ORDER,
    data: { orderId: order.id },
  });

// ---------- payment ----------
exports.markPaid = async (orderId, paymentId) => {
  const order = await getOrder(orderId);
  if (order.payment.status === PS.PAID || order.status !== S.PAYMENT_PENDING) {
    await subscriptionService.ensureForOrder(order);
    return order; // idempotent
  }
  const updated = await orderRepo.update(order.id, {
    status: S.PLACED,
    payment: {
      ...order.payment,
      status: PS.PAID,
      razorpayPaymentId: paymentId,
      paidAt: now(),
    },
    timeline: timeline(order, S.PLACED, "Online payment received"),
  });
  await subscriptionService.ensureForOrder(updated);
  await announceNewOrder(updated);
  await notify(order.customerId, {
    title: "Payment received",
    body: `Order ${order.orderNumber} is placed and waiting for confirmation.`,
    type: NT.ORDER,
    data: { orderId: order.id },
  });
  return updated;
};

exports.confirmPayment = async (
  customer,
  { orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature },
) => {
  const order = await getOrder(orderId);
  if (order.customerId !== customer.id)
    throw new ApiError(404, "Order not found");
  if (order.payment.razorpayOrderId !== razorpay_order_id)
    throw new ApiError(400, "Payment does not belong to this order");
  if (
    !paymentService.verifyPaymentSignature(
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    )
  )
    throw new ApiError(400, "Payment verification failed");
  return exports.markPaid(orderId, razorpay_payment_id);
};

// ---------- admin ----------
exports.adminAccept = async (admin, id, { deliveryBoyId } = {}) => {
  const order = await getOrder(id);
  expectStatus(order, [S.PLACED], "accept");
  const settings = await settingsService.get();
  const extra = {
    eta: buildEta(settings),
    acceptedBy: admin.id,
    acceptedAt: now(),
  };
  const pin = deliveryPin.generate();
  let updated = await orderRepo.acceptWithDeliveryPin(
    id,
    {
      status: S.ACCEPTED,
      timeline: timeline(order, S.ACCEPTED),
      ...extra,
    },
    {
      pinHash: deliveryPin.hash(pin),
      ...deliveryPin.encrypt(pin),
    },
  );
  if (deliveryBoyId) updated = await exports.assignDelivery(id, deliveryBoyId);

  await notify(order.customerId, {
    title: "Order accepted",
    body: `${extra.eta.message} Your delivery PIN is ${pin}.`,
    type: NT.ORDER,
    data: { orderId: id, status: S.ACCEPTED, deliveryPin: pin },
  });
  await notify(order.mavshiId, {
    title: "New order to prepare",
    body: `${order.orderNumber}: ${order.items.map((i) => `${i.name} x${i.quantity}`).join(", ")}`,
    type: NT.ORDER,
    data: { orderId: id },
  });
  return updated;
};

exports.adminReject = async (admin, id, reason) => {
  const order = await getOrder(id);
  expectStatus(order, [S.PLACED], "reject");
  // refund FIRST: if refund fails the order stays PLACED so admin can retry
  const payment = await refundIfPaid(order, reason);
  const updated = await setStatus(
    order,
    S.REJECTED,
    { rejectionReason: reason, rejectedBy: admin.id, payment },
    reason,
  );
  await subscriptionService.expireForOrder(id, S.REJECTED);
  const refunded = payment.status === PS.REFUNDED;
  await notify(order.customerId, {
    title: "Order rejected",
    body: `Reason: ${reason}.${refunded ? " Your payment has been refunded (takes 5-7 working days to reflect)." : ""}`,
    type: NT.ORDER,
    data: { orderId: id, status: S.REJECTED },
  });
  return updated;
};

exports.adminCancel = async (admin, id, reason) => {
  const order = await getOrder(id);
  expectStatus(order, [S.ACCEPTED, S.PREPARING, S.READY], "cancel");
  const payment = await refundIfPaid(order, reason); // refund first; on failure the order is left untouched
  const updated = await setStatus(
    order,
    S.CANCELLED,
    { payment, cancelReason: reason, cancelledBy: admin.id },
    reason,
  );
  await subscriptionService.expireForOrder(id, S.CANCELLED);
  const refunded = payment.status === PS.REFUNDED;
  await notify(order.customerId, {
    title: "Order cancelled",
    body: `Reason: ${reason}.${refunded ? " Your payment has been refunded (takes 5-7 working days to reflect)." : ""}`,
    type: NT.ORDER,
    data: { orderId: id, status: S.CANCELLED },
  });
  await notify(order.mavshiId, {
    title: "Order cancelled",
    body: `${order.orderNumber}: ${reason}`,
    type: NT.ORDER,
    data: { orderId: id },
  });
  if (order.deliveryBoyId)
    await notify(order.deliveryBoyId, {
      title: "Delivery cancelled",
      body: order.orderNumber,
      type: NT.DELIVERY,
      data: { orderId: id },
    });
  return updated;
};

exports.assignDelivery = async (id, deliveryBoyId) => {
  const order = await getOrder(id);
  expectStatus(
    order,
    [S.ACCEPTED, S.PREPARING, S.READY],
    "assign delivery for",
  );
  const boy = await userRepo.getById(deliveryBoyId);
  if (!boy || boy.role !== ROLES.DELIVERY || boy.status !== USER_STATUS.ACTIVE)
    throw new ApiError(400, "Delivery boy not found or not active");
  if (boy.pincode !== order.delivery.pincode)
    throw new ApiError(
      400,
      `Delivery boy serves pincode ${boy.pincode}, order is for ${order.delivery.pincode}`,
    );
  if (boy.isAvailable === false)
    throw new ApiError(400, "Delivery boy is currently unavailable");

  const updated = await orderRepo.update(id, {
    deliveryBoyId: boy.id,
    deliveryBoy: {
      id: boy.id,
      name: boy.fullName,
      mobile: boy.mobile,
      vehicleType: boy.profile?.vehicleType || null,
    },
    timeline: timeline(order, order.status, `Assigned to ${boy.fullName}`),
  });
  await subscriptionService.notifyAssignedDeliveryBoy(order, boy.id);
  await notify(boy.id, {
    title: "New delivery assigned",
    body: `${order.orderNumber} to ${order.delivery.address}`,
    type: NT.DELIVERY,
    data: { orderId: id },
  });
  await notify(order.customerId, {
    title: "Delivery partner assigned",
    body: `${boy.fullName} will deliver your order.`,
    type: NT.DELIVERY,
    data: { orderId: id },
  });
  return updated;
};

// ---------- mavshi ----------
exports.mavshiSetStatus = async (mavshi, id, status) => {
  const order = await getOrder(id);
  if (order.mavshiId !== mavshi.id) throw new ApiError(404, "Order not found");
  const flow = {
    [S.PREPARING]: [S.ACCEPTED],
    [S.READY]: [S.PREPARING, S.ACCEPTED],
  };
  expectStatus(order, flow[status], `mark as ${status}`);
  const updated = await setStatus(order, status);
  await notify(order.customerId, {
    title: status === S.READY ? "Food is ready" : "Preparing your food",
    body: `Order ${order.orderNumber}`,
    type: NT.ORDER,
    data: { orderId: id, status },
  });
  if (status === S.READY && order.deliveryBoyId)
    await notify(order.deliveryBoyId, {
      title: "Order ready for pickup",
      body: order.orderNumber,
      type: NT.DELIVERY,
      data: { orderId: id },
    });
  return updated;
};

// ---------- delivery boy ----------
const ownDelivery = async (boy, id) => {
  const o = await getOrder(id);
  if (o.deliveryBoyId !== boy.id) throw new ApiError(404, "Order not found");
  return o;
};
// food must not leave or be delivered before the date the customer selected
const assertDeliveryDateReached = (order) => {
  if (order.startDate > todayIST()) {
    throw new ApiError(
      409,
      `Delivery is scheduled for ${order.startDate}. It cannot be delivered before that date.`,
    );
  }
};

exports.pickup = async (boy, id) => {
  const order = await ownDelivery(boy, id);
  expectStatus(order, [S.ACCEPTED, S.PREPARING, S.READY], "pick up");
  assertDeliveryDateReached(order);
  await subscriptionService.assertOrderNotPaused(order);
  const updated = await setStatus(order, S.OUT_FOR_DELIVERY);
  await notify(order.customerId, {
    title: "Out for delivery",
    body: `${boy.fullName} is on the way with ${order.orderNumber}.`,
    type: NT.DELIVERY,
    data: { orderId: id, status: S.OUT_FOR_DELIVERY },
  });
  return updated;
};

exports.deliver = async (boy, id, pin) => {
  const order = await ownDelivery(boy, id);
  expectStatus(order, [S.OUT_FOR_DELIVERY], "deliver");
  await subscriptionService.assertOrderNotPaused(order);
  const pinRecord = await orderRepo.getDeliveryPin(id);
  if (!pinRecord?.pinHash || !deliveryPin.verify(pin, pinRecord.pinHash)) {
    throw new ApiError(400, "Invalid delivery PIN");
  }
  const payment =
    order.payment.method === PM.COD
      ? {
          ...order.payment,
          status: PS.PAID,
          paidAt: now(),
          collectedBy: boy.id,
        }
      : order.payment;
  const updated = await setStatus(order, S.DELIVERED, {
    payment,
    deliveredAt: now(),
  });
  await notify(order.customerId, {
    title: "Delivered",
    body: `Order ${order.orderNumber} delivered. Enjoy your meal!`,
    type: NT.ORDER,
    data: { orderId: id, status: S.DELIVERED },
  });
  await notify(order.mavshiId, {
    title: "Order delivered",
    body: order.orderNumber,
    type: NT.ORDER,
    data: { orderId: id },
  });
  notifyAdmins({
    title: "Order delivered",
    body: `${order.orderNumber} delivered by ${boy.fullName}${order.payment.method === PM.COD ? ` (COD ₹${order.pricing.total} collected)` : ""}`,
    type: NT.ORDER,
    data: { orderId: id },
  });
  return updated;
};

exports.setTraffic = async (boy, id, { level, note }) => {
  const order = await ownDelivery(boy, id);
  expectStatus(order, ACTIVE_FOR_DELIVERY, "update traffic for");
  const settings = await settingsService.get();
  const eta = buildEta(settings, level, note);
  const updated = await orderRepo.update(id, { eta });
  await notify(order.customerId, {
    title:
      level === TRAFFIC.NORMAL
        ? "Traffic cleared"
        : "Delivery delayed by traffic",
    body: eta.message,
    type: NT.DELIVERY,
    data: { orderId: id },
  });
  return updated;
};

// ---------- customer ----------
exports.cancelByCustomer = async (customer, id, reason) => {
  const order = await getOrder(id);
  if (order.customerId !== customer.id)
    throw new ApiError(404, "Order not found");
  expectStatus(
    order,
    [S.PAYMENT_PENDING, S.PLACED, S.ACCEPTED, S.PREPARING, S.READY],
    "cancel",
  );
  orderSchedule.assertCancellationWindow(order);
  const payment = await refundIfPaid(order, reason || "Cancelled by customer");
  const updated = await setStatus(
    order,
    S.CANCELLED,
    { payment, cancelReason: reason || null },
    reason,
  );
  await subscriptionService.expireForOrder(id, S.CANCELLED);
  await notifyAdmins({
    title: "Order cancelled",
    body: `${order.orderNumber} cancelled by customer`,
    type: NT.ORDER,
    data: { orderId: id },
  });
  await notify(order.mavshiId, {
    title: "Order cancelled",
    body: order.orderNumber,
    type: NT.ORDER,
    data: { orderId: id, status: S.CANCELLED },
  });
  if (order.deliveryBoyId) {
    await notify(order.deliveryBoyId, {
      title: "Delivery cancelled",
      body: order.orderNumber,
      type: NT.DELIVERY,
      data: { orderId: id, status: S.CANCELLED },
    });
  }
  return updated;
};

exports.tracking = async (customer, id) => {
  const order = await getOrder(id);
  if (order.customerId !== customer.id)
    throw new ApiError(404, "Order not found");
  const boy = order.deliveryBoyId
    ? await userRepo.getById(order.deliveryBoyId)
    : null;
  const live = ACTIVE_FOR_DELIVERY.includes(order.status);
  const loc = boy && live ? boy.currentLocation : null;
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    rejectionReason: order.rejectionReason,
    refund: order.payment.refund,
    eta: order.eta,
    deliveryBoy:
      boy && live
        ? {
            name: boy.fullName,
            mobile: boy.mobile,
            vehicleType: boy.profile?.vehicleType,
            currentLocation: loc,
          }
        : null,
    locationMessage:
      loc && loc.areaName
        ? `Your delivery partner is currently in ${loc.areaName}`
        : null,
    timeline: order.timeline,
  };
};

exports.ACTIVE_FOR_DELIVERY = ACTIVE_FOR_DELIVERY;
