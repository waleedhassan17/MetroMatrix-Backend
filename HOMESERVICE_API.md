# HOMESERVICE_API — Home Services Endpoint Reference

All endpoints are mounted at `/api` (see `src/app.js`, `src/modules/homeservice/routes/{index,adminRoutes}.js`).
Auth: `Authorization: Bearer <accessToken>` unless marked **public**. Response envelope is always
`{ success: boolean, data, message?, pagination? }`. Real-time events are documented separately in `SOCKET_API.md`.

Canonical booking status: `PENDING → ACCEPTED|REJECTED|CANCELLED → EN_ROUTE → ARRIVED → IN_PROGRESS → COMPLETED`
(see `src/modules/homeservice/services/statusMap.js`).

Trades (category slug → provider subtype): `electricians` → `electrician`, `plumbers` → `plumber`,
`ac-repairers` → `ac_repairer`, `cleaners` → `cleaner` (`services/serializers.js`). Each has its own service
menu priced from the provider's visit charge (`services/catalogue.js`); cleaners offer standard home cleaning
(×1), kitchen & bathroom deep clean (×1.5), sofa & carpet shampoo (×2) and full-home deep clean (×3).

Ranking ("best match") is distance (D), rating (R) and completion record (Q), each in [0, 1], weighted by the
admin-set `matchingWeights` and normalised by their sum: `score = (w_d·D + w_r·R + w_q·Q) / (w_d + w_r + w_q)`
(`services/discoveryPipeline.js`). Every card carries its `scoreBreakdown{distance,rating,quality}`; whether a
provider is online is shown (`isOnline`) but never changes the order. There is no learned model.

---

## Customer endpoints

| Method | Path | Body / Params | Response | Errors |
|---|---|---|---|---|
| GET | `/providers?category&lat&lng&maxDistanceKm&minRating&maxPrice&search&sort&page&limit` | query (**public**, `optionalAuth`). `category` = `electricians` \| `plumbers` \| `ac-repairers` \| `cleaners`; `sort` = `best` (default, the D/R/Q score) \| `nearest` \| `rating` \| `reviews` \| `price_low` \| `price_high`. An `available` filter from an older client is ignored | `{ providers: Provider[] (+distanceKm, distanceApprox, etaMinutes, matchingScore, scoreBreakdown{distance,rating,quality}), pagination, searchArea{nearYou,radiusKm,widened}, sort }` — `$geoNear` on the `providers` 2dsphere index when a location is known, plain `$match` otherwise; cached 30 s per ~1 km cell | 200 always (empty list if none) |
| GET | `/providers/:providerId` | — | `ProviderDetails` | 404 not found |
| GET | `/providers/:providerId/reviews?page&limit` | query | paginated review list | — |
| GET | `/service-categories` | — **(public)** | `ServiceCategory[]` | — |
| GET | `/user/home` | — | `{ categories, promotions }` | 401 |
| GET | `/bookings/init/:providerId` | — | `{ provider, addresses, timeSlots }` | 404 provider not found |
| POST | `/bookings` | `{ providerId, selectedDate, selectedTime, addressId, instructions? }` | `BookingConfirmation` | 400 no address, 404 provider |
| GET | `/bookings/:id` | — | full booking detail | 403 not a participant, 404 |
| GET | `/bookings/:id/service-status` | — | `ServiceStatus` | 403/404 |
| GET | `/bookings/:bookingId/tracking` | — | `TrackingData` (last known position) | 403/404 |
| PATCH | `/bookings/:id/status` | `{ status, reason? }` | `{ bookingId, status }` | 400 illegal transition |
| POST | `/bookings/:id/cancel` | `{ reason? }` | `{ success, bookingId }` | 400 not cancellable |
| POST | `/bookings/:id/dispute` | `{ reason, description?, evidence? }` (`evidence` = URLs from `POST /api/uploads/sign`, purpose `dispute_evidence`) | `{ disputeId, status }` | 400 open dispute exists / not your upload |
| GET | `/user/bookings?status` | query | `UserBooking[]` | 401 |
| POST | `/user/bookings/:bookingId/cancel` | — | `{ bookingId }` | 400/403 |
| PATCH | `/user/bookings/:bookingId/status` | `{ status }` | `{ bookingId, status }` | 400 illegal |
| POST | `/user/bookings/:bookingId/rate` | `{ rating, review? }` | `SubmittedReview` (bridges to `/reviews`) | 400 not completed/duplicate |
| GET | `/user/notifications` | — | `HSNotification[]` derived from statusHistory | 401 |
| GET | `/user/profile` | — | `UserProfileData` | 401 |
| PATCH | `/user/profile` | `Partial<UserProfile>` | `UserProfile` | 401 |
| POST | `/user/profile/avatar` | `{ avatar }` | `{ avatar }` | 401 |
| GET | `/user/addresses` | — | `UserAddress[]` | 401 |
| POST | `/user/addresses` | `{ label, address, city, isDefault?, coordinates? }` | `UserAddress` | 400 missing address |
| PATCH | `/user/addresses/:addressId` | partial | `UserAddress` | 404 |
| DELETE | `/user/addresses/:addressId` | — | `{ addressId }` | 404 |
| GET | `/chat/:bookingId` | — | `ChatData` (history) | 403/404 |
| POST | `/chat/:bookingId/messages` | `{ message }` | `ChatMessage` | 400 empty, 403/404 |
| GET | `/payments/:bookingId/init` | — | `PaymentData` (+ walletBalance) | 403/404 |
| POST | `/payments/process` | `{ bookingId, method, amount, tipAmount? }` | `Transaction` | 400 not completed / already paid / insufficient balance |
| GET | `/reviews/:bookingId/init` | — | `ReviewData` | 403/404 |
| POST | `/reviews` | `{ bookingId, providerId, rating, feedback, tags[] }` | `SubmittedReview` | 400 not completed / not customer / duplicate / bad rating |

## Provider endpoints

| Method | Path | Body / Params | Response | Errors |
|---|---|---|---|---|
| GET | `/provider/jobs?status&page&limit` | query (status = display bucket) | `{ jobs, stats, pagination }` | 401 |
| GET | `/provider/jobs/:jobId` | — | `JobDetail` | 403/404 |
| POST | `/provider/jobs/:jobId/accept` | — | `{ success, status }` | 400 illegal, 403 not assigned |
| POST | `/provider/jobs/:jobId/reject` | `{ reason? }` | `{ success, status }` | 400/403 |
| POST | `/provider/jobs/:jobId/start` | — | `{ success, status }` (→ EN_ROUTE) | 400/403 |
| POST | `/provider/jobs/:jobId/arrived` | — | `{ success, status }` | 400/403 |
| POST | `/provider/jobs/:jobId/start-work` | — | `{ startTime }` (→ IN_PROGRESS) | 400/403 |
| POST | `/provider/jobs/:jobId/complete-work` | — | `{ endTime, duration }` (→ COMPLETED) | 400/403 |
| POST | `/provider/jobs/:jobId/complete` | `{ finalAmount, notes?, photos? }` | `{ success }` | 400/403 |
| POST | `/provider/jobs/:jobId/finalize` | — | `{ completed }` | 400 not completed |
| GET | `/provider/jobs/:jobId/awaiting-approval` | — | `AwaitingApprovalData` | 403/404 |
| GET | `/provider/jobs/:jobId/approval-status` | — | `{ isApproved, approvalTime? }` | 403/404 |
| GET | `/provider/jobs/:jobId/in-progress` | — | `JobInProgressData` | 403/404 |
| GET | `/provider/jobs/:jobId/completion` | — | `JobCompletionData` | 403/404 |
| GET | `/provider/jobs/:jobId/navigation` | — | `NavigationParams` | 403/404 |
| GET | `/provider/jobs/:jobId/payment` | — | `PaymentInitData` | 403/404 |
| POST | `/provider/jobs/:jobId/request-payment` | `{ amount }` | `{ requestId }` | 400 not payable |
| POST | `/provider/jobs/:jobId/confirm-payment` | `{ transactionId }` | `{ confirmed }` | — |
| POST | `/provider/jobs/:jobId/confirm-cash` | — | `{ transactionId }` | 400 already paid |
| GET | `/provider/dashboard` | — | `DashboardData` | 401 |
| GET | `/provider/profile` | — | `ProviderDetails` | 401 |
| PATCH | `/provider/profile` | `{ name?, bio?, price?, city?, experience?, serviceRadius? }` | `Provider` | 401 |
| PATCH | `/provider/status` / `/provider/online-status` | `{ isOnline, base?: { lat, lng } }` — going online with a position samples the service base, unless the provider pinned one on purpose (and did not opt into `autoUpdateBaseOnOnline`) | `{ isOnline, serviceBase? }` | 401 |
| PUT | `/provider/location/base` | `{ lat, lng }` (inside Pakistan) — the coarse service base (~500 m grid) search measures distance from; the live track is never stored | `{ serviceBase: { latitude, longitude, source, updatedAt } }` | 400 bad / out-of-country coords |
| POST | `/provider/heartbeat` | — (every ~2 min while the app is open) | `{ recorded, nextInSeconds }` — keeps the Online dot on cards honest (never used for order) | 401 |
| GET | `/provider/earnings?period` | query | `EarningsData` (+ availableBalance, commissionPercent) | 401 |
| POST | `/provider/earnings/payout` / `/provider/payout-request` | `{ amount, method, accountDetails? }` | `{ payoutId, status }` | 400 below minimum / exceeds available balance |
| POST | `/provider/location` | `{ latitude, longitude, jobId? }` | `{ distance, duration }` | 400 bad coords |

## Admin endpoints (`/api/admin/*`, `protect + adminOnly`)

| Method | Path | Body / Params | Response | Errors |
|---|---|---|---|---|
| GET | `/admin/bookings?status&serviceCategory&provider&search&from&to&page&limit` | query | booking list | 403 non-admin |
| GET | `/admin/bookings/:id` | — | full detail + statusHistory + payment trail + dispute/review | 404 |
| PATCH | `/admin/bookings/:id/status` | `{ status, reason }` (reason **mandatory**) | `{ bookingId, status }` | 400 no reason, 400 illegal (force allowed) |
| POST | `/admin/bookings/:id/refund` | `{ amount?, reason }` (reason **mandatory**) | `{ refunded, amount, transactionId }` | 400 no reason/bad amount |
| GET | `/admin/disputes?status&page` | query | dispute list | — |
| PATCH | `/admin/disputes/:id` | `{ status, resolution?, refundAmount?, penalizeProvider?, reason? }` | `{ disputeId, status }` | 404 |
| GET | `/admin/payout-requests?status` | query | payout list (+ provider wallet balance) | — |
| PATCH | `/admin/payout-requests/:id` | `{ action: 'approve'\|'reject', reason? }` | `{ payoutId, status }` | 400 already decided / insufficient balance / no reason on reject |
| GET | `/admin/service-categories` | — | `ServiceCategory[]` | — |
| POST | `/admin/service-categories` | `{ name, slug, providerSubType, ... }` | created category | 400 missing fields |
| PATCH | `/admin/service-categories/:id` | partial | updated category | 404 |
| DELETE | `/admin/service-categories/:id` | — | `{ deleted }` | 404 |
| GET | `/admin/homeservice/dashboard` | — | tiles: pending approvals, bookings today, GMV today, open disputes, pending payouts, online providers | — |
| GET | `/admin/homeservice/analytics?from&to` | query | bookings over time/category/status, revenue, commission, avg completion time, cancellation rate, top providers | — |
| GET | `/admin/homeservice/settings` | — | radius, matching weights (`distance`, `rating`, `quality` — completion record), `onlineStaleMinutes` (Online dot only), min payout, avg speed | — |
| PATCH | `/admin/homeservice/settings` | partial; `matchingWeights` must give `distance`, `rating` and `quality`, each 0–1, adding up to 1 | updated settings | 400 any other weight key, or `ranking` |

Every admin mutation above writes an `HSAuditLog` record: admin id, action, target, before/after, reason.

## Server-to-server (`x-internal-key: INTERNAL_API_KEY`)

| Method | Path | Called by | Does |
|---|---|---|---|
| GET\|POST | `/api/internal/scheduler/tick` | realtime dyno every 5 min; GitHub Actions watchdog every 15 min | appointment reminders (−1 h), video reminders (−5 min), booking reminders (−1 h), request expiry — each claimed atomically, so overlapping ticks never double-send |
| POST | `/api/internal/homeservice/bookings/:bookingId/nearby` | realtime, when a live position is ~5 min away | once-only `booking_nearby` push + `provider_nearby` room event (`notifications.nearbyAt` claim) |

## Discovery, matching and recommendations (cross-module, mounted at `/api`)

| Method | Path | Notes |
|---|---|---|
| GET | `/search/services?q&lat&lng` | "My AC is dripping" → `{ interpreted{category,label,candidates,source:'rules'\|'llm'}, providers[≤3] }`; "ghar ki safai karwani hai" → `cleaners`. Keyword rules (English + Roman-Urdu) for the four trades first; Gemini (`GEMINI_API_KEY`) only for descriptions the rules cannot place; rate-limited (`nlq`). Urgency words do not filter by who is online |
| GET | `/recommendations/homeservice?lat&lng` | `userOnly`. "Book again" (providers rated ≥4★) + top matches in the trades this customer books, through the same discovery pipeline as search; `{ source, items[{provider, reason}] }` |


---

## Ownership & guards

- `protect` (JWT) on every route above except `/providers`, `/providers/:id`, `/providers/:id/reviews`, `/service-categories` (public reads).
- `userOnly` / `providerOnly` / `adminOnly` restrict role.
- `loadBookingWithAccess` (middleware) loads the booking with `customer`+`provider` populated and 403s anyone who is neither the customer, the assigned provider, nor an admin. This covers read access.
- The booking state machine (`bookingService.transition`) separately enforces WHO may make WHICH transition on top of that — only the ASSIGNED provider (not just any provider) may accept/reject/advance a job, and only the customer may cancel, and only before `IN_PROGRESS`.
