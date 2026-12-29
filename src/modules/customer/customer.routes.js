const router = require("express").Router();
const { Joi, pincode, location } = require("../../utils/validators");
const validate = require("../../middleware/validate");
const { protect, authorize } = require("../../middleware/auth");
const asyncHandler = require("../../utils/asyncHandler");
const ApiError = require("../../utils/ApiError");
const { ok, created } = require("../../utils/response");
const { userRepo, menuRepo, orderRepo } = require("../../repositories");
const orderService = require("../../services/order.service");
const subscriptionService = require("../../services/subscription.service");
const validation = require("./customer.validation");
const {
  ROLES,
  USER_STATUS,
  ORDER_STATUS,
  PLAN_DAYS,
} = require("../../constants");
const { toPublicUser, pick, planPrices } = require("../../utils/helpers");
const listPage = require("../../utils/listPage");

router.use(protect, authorize(ROLES.CUSTOMER));

router.put(
  "/profile",
  validate(
    Joi.object({
      fullName: Joi.string().trim().min(3).max(80),
      email: Joi.string().email(),
      address: Joi.string().trim().min(5).max(250),
      areaName: Joi.string().trim().max(100),
      pincode,
      location,
    }).min(1),
  ),
  asyncHandler(async (req, res) =>
    ok(
      res,
      toPublicUser(await userRepo.update(req.user.id, req.body)),
      "Profile updated",
    ),
  ),
);

// ---------- discover mess in my area ----------
const messCard = (m) => ({
  id: m.id,
  messName: m.profile?.messName || m.fullName,
  ownerName: m.fullName,
  areaName: m.areaName || null,
  address: m.address,
  pincode: m.pincode,
  cookingExperienceYears: m.profile?.cookingExperienceYears,
  messStartMonth: m.profile?.messStartMonth,
  messStartYear: m.profile?.messStartYear,
  profilePhoto: m.profilePhoto || null,
});

router.get(
  "/messes",
  validate(Joi.object({ pincode }), "query"),
  asyncHandler(async (req, res) => {
    const pin = req.query.pincode || req.user.pincode;
    const list = await userRepo.find(
      { role: ROLES.MAVSHI, status: USER_STATUS.ACTIVE, pincode: pin },
      { limit: 100 },
    );
    ok(
      res,
      list.map(messCard),
      list.length
        ? "Messes in your area"
        : "No mess available in this area yet",
      200,
      { pincode: pin },
    );
  }),
);

// Menu with day / week / month prices. Delivery charge is NOT included here.
router.get(
  "/messes/:id",
  asyncHandler(async (req, res) => {
    const m = await userRepo.getById(req.params.id);
    if (!m || m.role !== ROLES.MAVSHI || m.status !== USER_STATUS.ACTIVE)
      throw new ApiError(404, "Mess not found");
    const menu = (
      await menuRepo.find({ mavshiId: m.id, available: true }, { limit: 500 })
    ).map((i) => ({
      id: i.id,
      name: i.name,
      description: i.description,
      mealType: i.mealType,
      foodType: i.foodType,
      image: i.image,
      prices: planPrices(i),
    }));
    ok(res, {
      mess: messCard(m),
      menu,
      plans: Object.keys(PLAN_DAYS),
      note: "Prices are for food only. Delivery charge is added at checkout.",
    });
  }),
);

// ---------- orders ----------
router.post(
  "/orders/preview",
  validate(validation.order),
  asyncHandler(async (req, res) =>
    ok(res, await orderService.preview(req.user, req.body), "Order summary"),
  ),
);
router.post(
  "/orders",
  validate(validation.order),
  asyncHandler(async (req, res) =>
    created(
      res,
      await orderService.create(req.user, req.body),
      "Order created",
    ),
  ),
);
router.post(
  "/subscriptions",
  validate(validation.order),
  asyncHandler(async (req, res) =>
    created(
      res,
      await orderService.create(req.user, req.body),
      "Subscription order created",
    ),
  ),
);

router.get(
  "/subscriptions",
  asyncHandler(async (req, res) =>
    ok(
      res,
      await subscriptionService.listForCustomer(req.user.id),
      "Subscriptions",
    ),
  ),
);
router.get(
  "/subscriptions/:id",
  asyncHandler(async (req, res) =>
    ok(
      res,
      await subscriptionService.getForCustomer(req.user.id, req.params.id),
      "Subscription",
    ),
  ),
);
router.post(
  "/subscriptions/:id/renew",
  validate(validation.renewal),
  asyncHandler(async (req, res) =>
    created(
      res,
      await orderService.renewSubscription(req.user, req.params.id, req.body),
      "Renewal order created",
    ),
  ),
);
router.post(
  "/subscriptions/:id/pause",
  validate(
    Joi.object({
      pauseStartDate: Joi.string()
        .pattern(/^\d{4}-\d{2}-\d{2}$/)
        .required()
        .messages({
          "string.pattern.base": "pauseStartDate must be YYYY-MM-DD",
        }),
    }),
  ),
  asyncHandler(async (req, res) =>
    created(
      res,
      await subscriptionService.pauseOneDay(
        req.user.id,
        req.params.id,
        req.body.pauseStartDate,
      ),
      "Subscription pause scheduled",
    ),
  ),
);

// router.get(
//   "/orders",
//   validate(
//     Joi.object({ status: Joi.string().valid(...Object.values(ORDER_STATUS)) }),
//     "query",
//   ),
//   asyncHandler(async (req, res) =>
//     ok(
//       res,
//       await orderRepo.find({
//         customerId: req.user.id,
//         ...(req.query.status ? { status: req.query.status } : {}),
//       }),
//     ),
//   ),
// );
router.get(
  "/orders",
  validate(
    Joi.object({
      status: Joi.string().valid(...Object.values(ORDER_STATUS)),
      page: Joi.number().integer().min(1),
      limit: Joi.number().integer().min(1).max(50),
    }),
    "query",
  ),
  asyncHandler(async (req, res) =>
    listPage(
      res,
      await orderRepo.find({
        customerId: req.user.id,
        ...(req.query.status ? { status: req.query.status } : {}),
      }),
      req.query,
    ),
  ),
);

router.get(
  "/orders/:id",
  asyncHandler(async (req, res) =>
    ok(res, await orderService.getOrderFor(req.user, req.params.id)),
  ),
);
router.get(
  "/orders/:id/tracking",
  asyncHandler(async (req, res) =>
    ok(res, await orderService.tracking(req.user, req.params.id)),
  ),
);
router.post(
  "/orders/:id/cancel",
  validate(Joi.object({ reason: Joi.string().trim().max(200) })),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await orderService.cancelByCustomer(
        req.user,
        req.params.id,
        req.body.reason,
      ),
      "Order cancelled",
    ),
  ),
);

module.exports = router;
