/**
 * Provider matching score (FYP-II report): distance (D), rating (R) and
 * completion record (Q), each in [0, 1].
 *
 *   score = W.distance * D + W.rating * R + W.quality * Q
 *
 *   D = 1 - min(distance / radius, 1)
 *   R = rating / 5
 *   Q = completion rate (completed + 1) / (total + 2)
 *
 * These are the default weights. Admins tune them via
 * /api/admin/homeservice/settings (settingsService); matchingWeights there
 * overrides these.
 *
 * This is the reference formula, kept simple for the unit tests. The LIVE
 * ranking (services/discoveryPipeline.js) computes the same three terms in
 * MongoDB, uses a Bayesian average for R, and normalises the weighted sum by
 * the sum of the weights.
 */
const MATCHING_WEIGHTS = {
  distance: 0.4,
  rating: 0.4,
  quality: 0.2,
};

// Average urban driving speed for ETA estimates. 25 km/h reflects dense
// Lahore traffic; documented in the report alongside the matching score.
const AVG_URBAN_SPEED_KMH = 25;

/**
 * Pure scoring function — used both by the aggregation pipeline builder and
 * by unit tests that prove the documented algorithm is implemented.
 */
function matchingScore({ distanceMeters, radiusMeters, rating, completedBookings = 0, totalBookings = 0 }, weights = MATCHING_WEIGHTS) {
  const distanceScore = 1 - Math.min(distanceMeters / radiusMeters, 1);
  const ratingScore = (rating || 0) / 5;
  const done = Math.max(0, completedBookings || 0);
  const total = Math.max(done, totalBookings || 0);
  const qualityScore = (done + 1) / (total + 2);
  return (
    weights.distance * distanceScore +
    weights.rating * ratingScore +
    weights.quality * qualityScore
  );
}

function estimatedTravelMinutes(distanceMeters, speedKmh = AVG_URBAN_SPEED_KMH) {
  const km = distanceMeters / 1000;
  return Math.max(1, Math.round((km / speedKmh) * 60));
}

module.exports = { MATCHING_WEIGHTS, AVG_URBAN_SPEED_KMH, matchingScore, estimatedTravelMinutes };
