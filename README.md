# Mess App Backend (Node.js + Express + Firebase Firestore)

Roles: **ADMIN, MAVSHI (mess owner), DELIVERY (delivery boy), CUSTOMER**

## Quick start
1. `npm install`
2. Copy `.env.example` to `.env` and fill the values (see "Keys" below).
3. Download the Firebase **service account JSON** (Firebase Console > Project settings > Service accounts > Generate new private key), save it as `serviceAccountKey.json` in this folder.
4. `npm run seed`  (creates first admin, default settings, sample plans)
5. `npm run dev`  -> http://localhost:5000/health

Full API list with the purpose of every endpoint: **docs/API_DOCUMENTATION.md**

## Keys you must provide
| Service | What is needed |
|---|---|
| Razorpay | `RAZORPAY_KEY_ID` (starts `rzp_test_`/`rzp_live_`) **and** `RAZORPAY_KEY_SECRET` (+ webhook secret for webhooks); required when using payments |
| Cloudinary | `CLOUDINARY_CLOUD_NAME` + `CLOUDINARY_API_KEY` + `CLOUDINARY_API_SECRET`; required when uploading images |
| Firebase | `FIREBASE_PROJECT_ID` and credentials for the Admin SDK (service account JSON or Application Default Credentials); required for Firestore and push. The `google-services.json` and web push (VAPID) key are for the **Android app**, not the server |

Razorpay and Cloudinary credentials are only needed for their respective features. The API can start without them, but those features return a configuration error until credentials are set.

## Structure
```
src/
  config/        env, firebase, cloudinary, razorpay
  constants/     roles, statuses
  middleware/    auth (JWT + role guard), validate (Joi), upload (multer), error
  repositories/  BaseRepository (generic Firestore CRUD) + collections
  services/      order, payment, notification(FCM), settings, cloudinary, sms
  utils/         ApiError, asyncHandler, response, helpers, validators
  modules/       auth, user, notification, public, admin, mavshi, delivery, customer, payment
scripts/seed.js
```
