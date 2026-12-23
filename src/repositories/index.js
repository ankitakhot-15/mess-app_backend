const { db } = require('../config/firebase');
const BaseRepository = require('./BaseRepository');
const ApiError = require('../utils/ApiError');
const { now, addDays, todayIST } = require('../utils/helpers');
const { ORDER_STATUS, PLAN_DAYS, SUBSCRIPTION_STATUS, SUBSCRIPTION_PAUSE_STATUS } = require('../constants');
const subscriptionPause = require('../utils/subscriptionPause');
const { isRenewalWindow } = require('../utils/subscriptionDates');

class UserRepository extends BaseRepository {
  constructor() { super('users'); }

  findByMobile(mobile) { return this.findOne({ mobile }); }

  /** Creates a user and guarantees the mobile number is unique (transaction on mobile_index). */
  async createUnique(data) {
    const userRef = this.col.doc();
    const idxRef = db.collection('mobile_index').doc(data.mobile);
    const doc = { ...data, createdAt: now(), updatedAt: now() };
    await db.runTransaction(async (t) => {
      const s = await t.get(idxRef);
      if (s.exists) throw new ApiError(409, 'This mobile number is already registered');
      t.set(idxRef, { userId: userRef.id });
      t.set(userRef, doc);
    });
    return { id: userRef.id, ...doc };
  }

  async remove(user) {
    const batch = db.batch();
    batch.delete(this.col.doc(user.id));
    batch.delete(db.collection('mobile_index').doc(user.mobile));
    await batch.commit();
  }
}

class OrderRepository extends BaseRepository {
  constructor() { super('orders'); }

  async acceptWithDeliveryPin(id, changes, pinRecord) {
    const orderRef = this.col.doc(id);
    const pinRef = db.collection('deliveryPins').doc(id);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(orderRef);
      if (!snapshot.exists) throw new ApiError(404, 'Order not found');
      const current = snapshot.data();
      if (current.status !== ORDER_STATUS.PLACED) throw new ApiError(409, `Cannot accept an order that is ${current.status}`);

      const timestamp = now();
      const updated = { ...changes, updatedAt: timestamp };
      transaction.update(orderRef, updated);
      transaction.set(pinRef, { ...pinRecord, createdAt: timestamp });
      return { id: snapshot.id, ...current, ...updated };
    });
  }

  async getDeliveryPin(id) {
    const snapshot = await db.collection('deliveryPins').doc(id).get();
    return snapshot.exists ? snapshot.data() : null;
  }
}

class SubscriptionRepository extends BaseRepository {
  constructor() { super('subscriptions'); }

  async claimRenewal(id, customerId, currentDate, renewalOrderId) {
    const subscriptionRef = this.col.doc(id);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(subscriptionRef);
      if (!snapshot.exists) return null;

      const subscription = { id: snapshot.id, ...snapshot.data() };
      if (subscription.customerId !== customerId) return null;
      if (![SUBSCRIPTION_STATUS.ACTIVE, SUBSCRIPTION_STATUS.EXPIRED].includes(subscription.status)) {
        throw new ApiError(409, 'Only active or expired subscriptions can be renewed');
      }
      if (subscription.terminationReason) {
        throw new ApiError(409, 'A cancelled or rejected subscription cannot be renewed');
      }
      if (subscription.renewedAt) {
        throw new ApiError(409, 'This subscription has already been renewed');
      }
      if (!isRenewalWindow(subscription.endDate, currentDate)) {
        throw new ApiError(409, 'Subscriptions can only be renewed from the final day before expiry onward');
      }

      if (subscription.renewalOrderId) {
        const existingOrderRef = db.collection('orders').doc(subscription.renewalOrderId);
        const existingOrderSnapshot = await transaction.get(existingOrderRef);
        if (existingOrderSnapshot.exists && ![
          ORDER_STATUS.CANCELLED,
          ORDER_STATUS.REJECTED,
        ].includes(existingOrderSnapshot.data().status)) {
          return {
            subscription,
            existingOrder: { id: existingOrderSnapshot.id, ...existingOrderSnapshot.data() },
          };
        }
        if (
          !existingOrderSnapshot.exists &&
          subscription.renewalRequestedAt &&
          Date.now() - new Date(subscription.renewalRequestedAt).getTime() < 5 * 60 * 1000
        ) {
          throw new ApiError(409, 'A renewal order is already being created');
        }
      }

      const timestamp = now();
      transaction.update(subscriptionRef, {
        renewalOrderId,
        renewalRequestedAt: timestamp,
        updatedAt: timestamp,
      });
      return { subscription };
    });
  }

  async releaseRenewal(id, renewalOrderId) {
    const ref = this.col.doc(id);
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists || snapshot.data().renewalOrderId !== renewalOrderId) return;
      transaction.update(ref, {
        renewalOrderId: null,
        renewalRequestedAt: null,
        updatedAt: now(),
      });
    });
  }

  async claimExpiryReminder(id, expiryDate, currentDate) {
    const ref = this.col.doc(id);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return null;
      const subscription = snapshot.data();
      if (
        ![SUBSCRIPTION_STATUS.ACTIVE, SUBSCRIPTION_STATUS.EXPIRED].includes(subscription.status) ||
        subscription.endDate !== expiryDate ||
        currentDate < addDays(expiryDate, -3) ||
        subscription.lastExpiryReminderDate === currentDate ||
        subscription.terminationReason ||
        subscription.renewedAt
      ) return null;

      const timestamp = now();
      transaction.update(ref, {
        lastExpiryReminderDate: currentDate,
        expiryReminderSentAt: timestamp,
        updatedAt: timestamp,
      });
      return {
        id: snapshot.id,
        ...subscription,
        lastExpiryReminderDate: currentDate,
        expiryReminderSentAt: timestamp,
      };
    });
  }

  async markRenewed(subscriptionId, renewalOrderId) {
    const ref = this.col.doc(subscriptionId);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return null;
      const subscription = snapshot.data();
      if (
        subscription.renewalOrderId !== renewalOrderId ||
        subscription.renewedAt
      ) return null;
      transaction.update(ref, {
        renewedAt: now(),
        renewedByOrderId: renewalOrderId,
        updatedAt: now(),
      });
      return { id: snapshot.id, ...subscription };
    });
  }

  async ensureForOrder(order) {
    const ref = this.col.doc(order.id);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (snapshot.exists) return { id: snapshot.id, ...snapshot.data() };

      const timestamp = now();
      const subscription = {
        orderId: order.id,
        renewalOfSubscriptionId: order.renewalOfSubscriptionId || null,
        customerId: order.customerId,
        mavshiId: order.mavshiId,
        deliveryBoyId: order.deliveryBoyId || null,
        plan: order.plan,
        durationDays: PLAN_DAYS[order.plan] || 0,
        startDate: order.startDate,
        endDate: order.endDate,
        status: SUBSCRIPTION_STATUS.ACTIVE,
        totalPausedDays: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      transaction.create(ref, subscription);
      return { id: ref.id, ...subscription };
    });
  }

  async requestOneDayPause(subscriptionId, customerId, pauseStartDate) {
    const subscriptionRef = this.col.doc(subscriptionId);
    const pauseRef = db.collection('subscription_pauses').doc();
    return db.runTransaction(async (transaction) => {
      const subscriptionSnapshot = await transaction.get(subscriptionRef);
      if (!subscriptionSnapshot.exists) return null;

      const subscription = { id: subscriptionSnapshot.id, ...subscriptionSnapshot.data() };
      if (subscription.customerId !== customerId) return null;

      const pausesQuery = db.collection('subscription_pauses').where('subscriptionId', '==', subscriptionId);
      const pausesSnapshot = await transaction.get(pausesQuery);
      const pauses = pausesSnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      const activePauses = pauses.filter((pause) =>
        [SUBSCRIPTION_PAUSE_STATUS.SCHEDULED, SUBSCRIPTION_PAUSE_STATUS.ACTIVE].includes(pause.status));
      subscriptionPause.assertPauseRequest(subscription, activePauses, pauseStartDate, todayIST());

      const timestamp = now();
      const pause = {
        subscriptionId,
        pauseStartDate,
        pauseEndDate: pauseStartDate,
        status: SUBSCRIPTION_PAUSE_STATUS.SCHEDULED,
        pausedDays: 1,
        extensionApplied: false,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      transaction.create(pauseRef, pause);
      return { subscription, pause: { id: pauseRef.id, ...pause } };
    });
  }
}

module.exports = {
  userRepo: new UserRepository(),
  menuRepo: new BaseRepository('menuItems'),
  orderRepo: new OrderRepository(),
  subscriptionRepo: new SubscriptionRepository(),
  subscriptionPauseRepo: new BaseRepository('subscription_pauses'),
  planRepo: new BaseRepository('plans'),
  notificationRepo: new BaseRepository('notifications'),
  otpRepo: new BaseRepository('otps'),
  settingsRepo: new BaseRepository('settings'),
  broadcastRepo: new BaseRepository('broadcasts'),
};
