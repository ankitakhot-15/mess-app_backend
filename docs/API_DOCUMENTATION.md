# Mess App – API Documentation

Base URL: `http://localhost:5000/api/v1`
Auth: `Authorization: Bearer <token>` (token returned by register/login)
Every response: `{ "success": true|false, "message": "...", "data": ..., "meta"?: ..., "errors"?: [...] }`

---

## 1. Concepts

**Roles:** `ADMIN`, `MAVSHI`, `DELIVERY`, `CUSTOMER`. Each route is protected by a role guard.

**Two different "subscriptions":**
- *Mavshi plan* – platform plan (name, duration, fee) the admin assigns to a mavshi while approving. Managed in `/admin/plans`.
- *Customer meal plan* – `DAY` (one day), `WEEK` (7 days), or `MONTH` (same calendar date in the next month). There is no YEAR plan. A one-day plan uses the normal DAY menu price; it is not free. Price = `price` / `weeklyPrice` (default price×7) / `monthlyPrice` (default price×30) of the menu item.
- Customer meal-plan orders create a customer subscription after COD placement or successful online payment. This is separate from the mavshi platform plan.
- Month subscriptions end on the matching calendar date next month (for example, Jan 23 -> Feb 23; month-end dates are clamped to the last valid date). A one-day pause extends the end date by one calendar day.

**Pricing & delivery charge:** Menu prices never include delivery. Delivery charge is set only by admin (`PUT /admin/settings`) and is shown as a separate line in the order summary (`/customer/orders/preview`) and the order.

**Mavshi status:** `PENDING` -> `ACTIVE` (accepted) or `REJECTED` (with `rejectionReason`). Rejected mavshi can edit profile (`PUT /mavshi/profile`) to re-submit.

**Order status flow**
```
ONLINE: PAYMENT_PENDING -> (payment verified) -> PLACED
COD:                                              PLACED
PLACED -> ACCEPTED (admin)  | REJECTED (admin, reason, auto refund if paid online) | CANCELLED (customer)
ACCEPTED -> PREPARING -> READY (mavshi)
ACCEPTED/PREPARING/READY -> OUT_FOR_DELIVERY (delivery boy pickup) -> DELIVERED
```
Admin assigns a delivery boy (same pincode) when accepting or later.

**ETA & traffic:** On accept, ETA = `baseDeliveryMinutes` (default 25). Delivery boy reports traffic (`NORMAL/MODERATE/HEAVY`) and ETA becomes base + extra minutes (defaults 0/10/20); customer is notified.

**Notifications:** every important event is stored (`/notifications`) and sent as FCM push to the user's registered token.

---

## 2. Auth (public)

| Method | Endpoint | Purpose / why useful |
|---|---|---|
| POST | `/auth/register/mavshi` | Mess owner signs up with name, mobile, address, pincode, cooking experience, mess start month/year and food pricing. Status starts `PENDING` and admins are notified. |
| POST | `/auth/register/delivery` | Delivery boy signs up. Pincode must already have an approved mess (see `/public/service-areas`). |
| POST | `/auth/register/customer` | Customer signs up with basic details (+ password while OTP is off). |
| POST | `/auth/login` | `{mobile,password}` for admin, mavshi, delivery (and customer while OTP is off). Mavshi response contains `notice` (pending / rejected + reason). |
| POST | `/auth/otp/send` | (Optional, `OTP_ENABLED=true`) send OTP to customer. |
| POST | `/auth/otp/verify` | Verify OTP -> token. |
| POST | `/auth/otp/firebase-login` | Alternative OTP: app verifies phone with Firebase Phone Auth, sends `idToken`, gets our token. No SMS provider needed. |

Mavshi register body:
```json
{
  "fullName": "Sunita Patil", "mobile": "9876543210", "password": "Pass@1234",
  "address": "Shivaji Nagar, Near Temple", "areaName": "Shivaji Nagar", "pincode": "416001",
  "messName": "Sunita Mess", "cookingExperienceYears": 8, "messStartMonth": 6, "messStartYear": 2019,
  "pricing": [
    { "name": "Veg Thali", "mealType": "LUNCH", "foodType": "VEG", "price": 80, "weeklyPrice": 520, "monthlyPrice": 2100 }
  ]
}
```

`GET /public/service-areas` – list of pincodes/areas with approved mess (for delivery registration and customer area picker).

---

## 3. Common (any logged-in user)

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/users/me` | Current profile |
| PUT | `/users/me/fcm-token` `{token}` | Save device token so push notifications work |
| PUT | `/users/me/password` | Change password |
| POST | `/users/me/photo` (multipart `photo`) | Profile photo to Cloudinary |
| GET | `/notifications` | In-app notification list (+ `meta.unread`) |
| PATCH | `/notifications/:id/read`, `/notifications/read-all` | Mark read |

---

## 4. Admin (`ADMIN` only)

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/admin/dashboard` | Counts (customers, mavshis, delivery boys, pending requests, orders), `ordersToday`, `revenue`, `revenueToday`, `blockedUsers`, `recentOrders` |
| GET | `/admin/mavshis?status=PENDING&pincode=&page=&limit=` | Review mavshi requests |
| GET | `/admin/mavshis/:id` | Mavshi details + menu/pricing |
| PATCH | `/admin/mavshis/:id/approve` `{planId?}` | Accept. If `planId` is given the plan is assigned directly; if the plan is missing/inactive the request is **not** approved (400) so admin can pick another plan or reject. Mavshi gets notification. |
| PATCH | `/admin/mavshis/:id/reject` `{reason}` | Reject; reason is saved and pushed to mavshi (also shown on login/`/mavshi/status`). |
| PATCH | `/admin/mavshis/:id/plan` `{planId}` | Change plan later |
| GET/POST | `/admin/plans` | List / create mavshi plans |
| PUT/DELETE | `/admin/plans/:id` | Update / delete plan |
| GET | `/admin/users?role=&status=&pincode=&search=` | Manage all roles |
| POST | `/admin/users` | Create any user incl. another admin |
| GET/PUT/DELETE | `/admin/users/:id` | View / edit / delete |
| PATCH | `/admin/users/:id/status` `{status: ACTIVE|BLOCKED, reason}` | Block / unblock (takes effect immediately). Unblock restores the earlier status (a PENDING mavshi stays PENDING). User is notified when blocked. |
| PATCH | `/admin/users/:id/password` `{newPassword}` | Reset any user's password (user is notified) |
| GET | `/admin/orders?status=&pincode=&paymentStatus=&paymentMethod=&mavshiId=&deliveryBoyId=&search=&from=YYYY-MM-DD&to=YYYY-MM-DD&page=&limit=` | All orders. `search` matches order no., customer name/mobile, mess name |
| GET | `/admin/orders/:id` | Order detail |
| PATCH | `/admin/orders/:id/accept` `{deliveryBoyId?}` | Accept order, generate a six-digit delivery PIN, set ETA, and notify customer + mavshi |
| PATCH | `/admin/orders/:id/reject` `{reason}` | Reject with reason. Paid online orders are **auto refunded** via Razorpay first; if refund fails the order stays `PLACED` for retry. |
| PATCH | `/admin/orders/:id/assign` `{deliveryBoyId}` | Assign delivery boy (must be active, available, same pincode) |
| PATCH | `/admin/orders/:id/cancel` `{reason}` | Cancel an ACCEPTED / PREPARING / READY order. Online payments are refunded first; customer, mess and delivery boy are notified |
| GET | `/admin/delivery-boys?pincode=&available=&status=&page=&limit=` | All delivery boys with `isAvailable` and live `activeOrders` count |
| GET | `/admin/delivery-boys/available?pincode=` | Pick a delivery boy |
| POST | `/admin/notifications/send` `{target: USER\|ROLE\|ALL, userId?, role?, title, body}` | Send an in-app + push announcement. Returns recipient count |
| GET | `/admin/notifications/sent?page=&limit=` | History of announcements sent by admins |
| GET/PUT | `/admin/settings` | **Delivery charge** (admin only), base delivery minutes, traffic extra minutes |
| GET | `/admin/subscriptions?status=&plan=&pincode=&search=&page=&limit=` | List customer subscriptions for the admin panel |
| POST | `/admin/subscriptions` | Create a paid meal-plan order/subscription for a customer |
| GET | `/admin/subscriptions/:id` | View subscription dates, status, renewal eligibility, linked order and pause history |
| POST | `/admin/subscriptions/:id/renew` | Create a renewal order from the final day before expiry onward |

### Accepting an order and delivery PIN

Accept an order to generate its six-digit delivery PIN. The PIN is sent to the customer in the order-accepted notification; it is not included in the admin response or delivery partner's order details.

```http
PATCH /api/v1/admin/orders/:id/accept
Authorization: Bearer <admin-token>
Content-Type: application/json
```

```json
{ "deliveryBoyId": "delivery-user-id" }
```

The request body may be `{}` if a delivery partner will be assigned later. The customer's notification data includes:

```json
{
  "orderId": "order-id",
  "status": "ACCEPTED",
  "deliveryPin": "483201"
}
```

The customer can also retrieve the PIN from `GET /api/v1/customer/orders/:id`; it is available only while the order is active.

### Admin subscription APIs

Create a paid subscription for a customer. The `order` object uses the same fields as the customer order API. Choose `DAY` for a paid one-day plan, `WEEK`, or `MONTH`. This does not create a free trial.

```http
POST /api/v1/admin/subscriptions
Authorization: Bearer <admin-token>
Content-Type: application/json
```

```json
{
  "customerId": "customer-456",
  "order": {
    "mavshiId": "mavshi-789",
    "plan": "MONTH",
    "startDate": "2027-01-23",
    "deliveryTime": "12:30",
    "items": [{ "menuItemId": "item-123", "quantity": 1 }],
    "paymentMethod": "ONLINE"
  }
}
```

The response has the same `data.order` and optional `data.razorpay` shape as `POST /customer/orders`. For `ONLINE`, the customer must complete payment through the existing `/payments/verify` flow; `COD` creates an order waiting for admin acceptance.

List subscriptions for the panel:

```http
GET /api/v1/admin/subscriptions?status=ACTIVE&plan=MONTH&page=1&limit=20
Authorization: Bearer <admin-token>
```

Each row includes order/customer details, `subscriptionStatus`, `totalPausedDays`, and `renewalAvailable`. Retrieve a subscription, linked order and pause history using its subscription ID (the order ID):

```http
GET /api/v1/admin/subscriptions/order-123
Authorization: Bearer <admin-token>
```

Renewal creates a new order using the existing plan/items/delivery details and defaults to ONLINE payment. Renewal is accepted starting on the calendar day before `endDate` and remains available after expiry. After expiry, the new order starts on the first date that satisfies the existing 24-hour advance-booking requirement. The request may override the plan or payment method:

```http
POST /api/v1/admin/subscriptions/order-123/renew
Authorization: Bearer <admin-token>
Content-Type: application/json
```

```json
{ "plan": "MONTH", "paymentMethod": "ONLINE" }
```

**Admin inbox:** admins receive notifications (list via `GET /notifications`, mark read, `DELETE /notifications/:id`) for: new mavshi request, mavshi re-submission, new customer, new delivery partner, new order (COD and paid online), order cancelled by customer, order delivered, and subscriptions expiring tomorrow.

---

## 5. Mavshi (`MAVSHI`)

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/mavshi/status` | Approval status, rejection reason, assigned plan (works while pending) |
| PUT | `/mavshi/profile` | Edit details; rejected mavshi is re-submitted for review |
| GET | `/mavshi/menu` | My menu & pricing |
| POST | `/mavshi/menu` | Add item (approved only) |
| PUT/DELETE | `/mavshi/menu/:id` | Edit price / availability / delete |
| POST | `/mavshi/menu/:id/image` (multipart `image`) | Food photo to Cloudinary |
| GET | `/mavshi/orders?status=` | Orders accepted by admin for my mess |
| PATCH | `/mavshi/orders/:id/status` `{status: PREPARING|READY}` | Update kitchen progress, customer & delivery boy notified |

---

## 6. Delivery boy (`DELIVERY`)

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/delivery/orders?type=active|history` | Orders assigned by admin |
| GET | `/delivery/orders/:id` | Detail (address, items, payment method) |
| PATCH | `/delivery/orders/:id/pickup` | Mark out for delivery |
| PATCH | `/delivery/orders/:id/deliver` `{pin}` | Verify the six-digit PIN generated when admin accepts the order, then mark delivered (COD is marked paid) |
| PATCH | `/delivery/orders/:id/traffic` `{level, note}` | Report traffic -> new ETA, customer notified |
| PATCH | `/delivery/location` `{lat,lng,areaName}` | Live location with area name; shown to customer |
| PATCH | `/delivery/availability` `{isAvailable}` | Go on/off duty |

To complete delivery, the assigned delivery partner first marks the order out for delivery, then submits the PIN provided by the customer:

```http
PATCH /api/v1/delivery/orders/:id/pickup
Authorization: Bearer <delivery-token>
```

```http
PATCH /api/v1/delivery/orders/:id/deliver
Authorization: Bearer <delivery-token>
Content-Type: application/json
```

```json
{ "pin": "483201" }
```

The API rejects a missing or incorrect PIN. Only the assigned delivery partner can complete an order in `OUT_FOR_DELIVERY` status. COD is marked paid after successful verification.

---

## 7. Customer (`CUSTOMER`)

| Method | Endpoint | Purpose |
|---|---|---|
| PUT | `/customer/profile` | Update details |
| GET | `/customer/messes?pincode=` | Mess available in my area (default: my pincode) |
| GET | `/customer/messes/:id` | Menu with `prices: {DAY, WEEK, MONTH}` (no delivery charge) |
| POST | `/customer/orders/preview` | Price summary: subtotal + delivery charge + total |
| POST | `/customer/orders` | Place an order for a selected date and delivery time (IST) at least 24 hours ahead. `ONLINE` returns Razorpay `{keyId, orderId, amount}`; `COD` goes to admin |
| POST | `/customer/subscriptions` | Create a subscription order (same body and payment flow as `/customer/orders`; choose DAY for a paid one-day plan, WEEK, or MONTH) |
| POST | `/payments/verify` | After Razorpay checkout, send `orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature`. Signature verified server side, order becomes `PLACED` |
| POST | `/payments/webhook` | Razorpay webhook (`payment.captured`) safety net. Set URL in Razorpay dashboard + `RAZORPAY_WEBHOOK_SECRET` |
| GET | `/customer/orders`, `/customer/orders/:id` | My orders; order detail includes `deliveryPin` after admin accepts; shows rejection reason & refund info |
| GET | `/customer/orders/:id/tracking` | ETA message ("delivered in about 25 min" / traffic delay), delivery boy and current area name, timeline |
| POST | `/customer/orders/:id/cancel` | Cancel at least 10 hours before scheduled delivery, including after admin acceptance (auto refund if paid) |
| GET | `/customer/subscriptions` | List my active, paused, and expired meal-plan subscriptions |
| GET | `/customer/subscriptions/:id` | View a subscription and its pause history |
| POST | `/customer/subscriptions/:id/pause` `{pauseStartDate}` | Schedule a one-calendar-day pause; only tomorrow or a later date within the subscription period is allowed |
| POST | `/customer/subscriptions/:id/renew` `{plan?, paymentMethod?}` | Create a renewal order from the final day before expiry onward |

Create order body:
```json
{
  "mavshiId": "abc123", "plan": "WEEK", "startDate": "2027-01-01", "deliveryTime": "12:30",
  "items": [{ "menuItemId": "item1", "quantity": 1 }],
  "delivery": { "address": "Flat 4, Rajarampuri", "pincode": "416001", "areaName": "Rajarampuri" },
  "paymentMethod": "ONLINE"
}
```
`deliveryTime` uses 24-hour `HH:mm` in India Standard Time (IST). Orders require a delivery date and time at least 24 hours in the future.

Create a subscription directly in the app using the same body:

```http
POST /api/v1/customer/subscriptions
Authorization: Bearer <customer-token>
Content-Type: application/json
```

`POST /customer/subscriptions` has the same response and payment behavior as `POST /customer/orders`. Supported plans are `DAY`, `WEEK`, and `MONTH`; `DAY` is a regular paid one-day plan, not a free trial. A MONTH plan ends on the same calendar date in the next month (for example, Jan 23 -> Feb 23; if that date does not exist, the end date is clamped to that month's last date). The paid amount is calculated using the selected menu item's server-side price.

Renewal is available starting on the calendar day before `endDate` and remains available after expiry. The subscription GET responses include `renewalAvailable: true|false` so the app can show or hide its renewal button. A renewal creates a new meal-plan order and uses the existing payment flow. After expiry, the next order starts on the first date that satisfies the existing 24-hour advance-booking requirement. The customer may keep the existing plan or select another supported plan:

```http
POST /api/v1/customer/subscriptions/order-123/renew
Authorization: Bearer <customer-token>
Content-Type: application/json
```

```json
{ "plan": "MONTH", "paymentMethod": "ONLINE" }
```

Both `plan` and `paymentMethod` are optional; when omitted, the current plan and ONLINE payment are used. The result has the same `data.order` and optional `data.razorpay` shape as a new order. Repeating the request returns the already-created renewal order instead of creating a duplicate.

Customers may cancel an order through `POST /api/v1/customer/orders/:id/cancel` with an optional reason:

```json
{ "reason": "Plans changed" }
```

Cancellation is allowed up to and including 10 hours before the scheduled delivery time, including after admin acceptance while the order is accepted, preparing, or ready. It is not allowed once the order is out for delivery. Paid online orders are refunded through the existing payment flow. A `409` response means the cancellation deadline has passed or the order is no longer cancellable.

Pause a subscription for a single future date:

```http
POST /api/v1/customer/subscriptions/ORDER_ID/pause
Authorization: Bearer <customer-token>
Content-Type: application/json
```

```json
{ "pauseStartDate": "2027-01-05" }
```

Use the order ID as the subscription ID. A subscription is available after its COD order is placed or online payment succeeds. Send one `pauseStartDate` (`YYYY-MM-DD`) per request; the pause lasts one calendar day, so `pauseEndDate` is the same date.

Successful response (`201 Created`):

```json
{
  "success": true,
  "message": "Subscription pause scheduled",
  "data": {
    "subscription": {
      "id": "order-123",
      "orderId": "order-123",
      "customerId": "customer-456",
      "mavshiId": "mavshi-789",
      "deliveryBoyId": null,
      "plan": "WEEK",
      "durationDays": 7,
      "startDate": "2027-01-01",
      "endDate": "2027-01-07",
      "status": "ACTIVE",
      "totalPausedDays": 0
    },
    "pause": {
      "id": "pause-abc",
      "subscriptionId": "order-123",
      "pauseStartDate": "2027-01-05",
      "pauseEndDate": "2027-01-05",
      "status": "SCHEDULED",
      "pausedDays": 1,
      "extensionApplied": false
    }
  }
}
```

In Flutter, load the customer's subscriptions with `GET /api/v1/customer/subscriptions`, show the pause action for an eligible subscription, then call the POST endpoint above with the customer's bearer token. Use `GET /api/v1/customer/subscriptions/:id` to refresh its current status and pause history. The `createdAt`/`updatedAt` timestamps are included in API responses even though omitted from this example.

Pause validation and errors:
- The date must be a valid calendar date, tomorrow or later, and within the subscription period. Today and past dates are rejected.
- Each request pauses exactly one day. Total paused days cannot exceed the original plan duration.
- A subscription must be `ACTIVE`; overlapping or duplicate pause dates are rejected.
- `400` means the date is not a real calendar date, is today/past, or is outside the subscription period; `401` means missing/invalid token; `403` means the caller is not a customer; `404` means the subscription is missing or belongs to another customer; `409` means the subscription is not active, the date overlaps another pause, or the pause limit is reached; `422` means the body is missing `pauseStartDate` or it is not formatted as `YYYY-MM-DD`.

The pause is shown in subscription history and creates in-app/push notifications for the customer, mavshi, admins, and the assigned delivery partner. A recurring pause-maintenance task marks the subscription `PAUSED` on that date and, after it ends, extends `endDate` and increments `totalPausedDays` once. The stored `extensionApplied` flag and a Firestore transaction make repeated task runs idempotent.

Starting three calendar days before `endDate`, the backend sends one in-app/push reminder each day to the customer, the subscription's mavshi, and admins. Reminders continue daily through expiry and after expiry until a renewal order is placed (COD) or paid (ONLINE). `lastExpiryReminderDate` prevents duplicate reminders from repeated maintenance-task runs. Renewals are accepted from the final day before expiry onward.

The current backend does not generate recurring daily order records. It rejects new orders for a paused date and prevents a linked scheduled order from being picked up or delivered on its paused date; it does not synthesize or reschedule other daily meals.

---

## 8. Firestore collections
`users` (all roles, `role` field), `mobile_index` (unique mobile), `menuItems`, `orders`, `subscriptions` (customer meal plans), `subscription_pauses`, `deliveryPins`, `plans` (mavshi platform plans), `notifications`, `otps`, `settings/global`.

## 9. Errors
`400` bad request, `401` not logged in, `403` wrong role / blocked / mavshi not approved, `404`, `409` conflict (duplicate mobile, wrong order state), `422` validation (`errors[]`), `429` rate limit, `502` payment/refund/upload provider failure.

## 10. Security notes
- Never commit `.env` or service account JSON. Rotate any key that was pasted in chat/screenshots.
- Prices and delivery charge are always calculated on the server.
- Payment signatures and webhooks are verified with HMAC.
- Passwords are bcrypt hashed; blocked users are rejected on the next request.
