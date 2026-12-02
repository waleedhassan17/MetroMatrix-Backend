/**
 * HS2 matching score — concrete evidence the documented algorithm (distance,
 * rating and completion record) is implemented with the documented weights.
 */
const {
  MATCHING_WEIGHTS,
  matchingScore,
  estimatedTravelMinutes,
} = require('../services/matchingService');

const RADIUS = 15000; // 15 km in metres

describe('weighted matching score', () => {
  it('uses the documented weights (distance 0.4 / rating 0.4 / completion record 0.2)', () => {
    expect(MATCHING_WEIGHTS).toEqual({ distance: 0.4, rating: 0.4, quality: 0.2 });
  });

  it('a provider 1km away rated 4.0 outranks one 12km away rated 5.0', () => {
    const near = matchingScore({ distanceMeters: 1000, radiusMeters: RADIUS, rating: 4.0 });
    const far = matchingScore({ distanceMeters: 12000, radiusMeters: RADIUS, rating: 5.0 });
    // No jobs yet: Q = (0+1)/(0+2) = 0.5 for both, worth 0.2*0.5 = 0.1.
    // near: 0.4*(1-1/15) + 0.4*0.8 + 0.1 = 0.3733 + 0.32 + 0.1 = 0.7933
    // far:  0.4*(1-12/15) + 0.4*1.0 + 0.1 = 0.08 + 0.40 + 0.1 = 0.58
    expect(near).toBeGreaterThan(far);
    expect(near).toBeCloseTo(0.7933, 3);
    expect(far).toBeCloseTo(0.58, 3);
  });

  it('a better completion record lifts the score by its weighted completion rate', () => {
    const base = { distanceMeters: 5000, radiusMeters: RADIUS, rating: 3 };
    const reliable = matchingScore({ ...base, completedBookings: 18, totalBookings: 18 }); // Q = 19/20
    const flaky = matchingScore({ ...base, completedBookings: 2, totalBookings: 18 }); // Q = 3/20
    expect(reliable - flaky).toBeCloseTo(MATCHING_WEIGHTS.quality * (19 / 20 - 3 / 20), 6);
  });

  it('being online does not change the score', () => {
    const base = { distanceMeters: 5000, radiusMeters: RADIUS, rating: 3 };
    expect(matchingScore({ ...base, isOnline: true })).toBe(matchingScore({ ...base, isOnline: false }));
  });

  it('distance beyond the radius clamps to zero distance score', () => {
    const outside = matchingScore({
      distanceMeters: 40000,
      radiusMeters: RADIUS,
      rating: 0,
      completedBookings: 0,
      totalBookings: 8, // Q = 1/10
    });
    expect(outside).toBeCloseTo(MATCHING_WEIGHTS.quality * 0.1, 10);
  });
});

describe('ETA from the average urban speed constant', () => {
  it('5 km at 25 km/h ≈ 12 minutes', () => {
    expect(estimatedTravelMinutes(5000)).toBe(12);
  });
  it('never returns less than 1 minute', () => {
    expect(estimatedTravelMinutes(50)).toBe(1);
  });
});
