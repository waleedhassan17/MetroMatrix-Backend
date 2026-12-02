/**
 * Home-services platform settings — ONE source of truth.
 *
 * HS2 (matching weights), HS4 (min payout) and HS5 (admin
 * settings screen) all read these values from here; the admin PATCH endpoint
 * writes them into the existing AdminSettings singleton under `homeservice`.
 */
const AdminSettings = require('../../../models/AdminSettings');
const { getOrSet, del } = require('../../../lib/cache');
const { k } = require('../../../lib/redis');

// Defaults. Matching weights are admin-tunable; nothing learns them.
// (cancellationWindowHours used to be listed and editable, but no cancellation
// path read it; customer cancellation is governed by booking status — see
// statusMap.js CUSTOMER_CANCELLABLE_FROM. Removed.)
// No commission: providers keep everything a customer pays. A
// commissionPercent stored before that decision is dropped on read
// (stripLegacy) and removed by scripts/migrations/06-remove-commission.js.
const DEFAULTS = {
  defaultSearchRadiusKm: 15,
  // Distance (D), rating (R) and completion record (Q). Normalised by their
  // sum at query time (services/discoveryPipeline.js).
  matchingWeights: {
    distance: 0.4,
    rating: 0.4,
    quality: 0.2,
  },
  // "Online" (shown on cards, never used for order) counts only if the
  // provider's app was seen this recently.
  onlineStaleMinutes: 30,
  minPayoutAmount: 500,
  // Average urban driving speed used for ETA estimates (Lahore traffic).
  avgUrbanSpeedKmh: 25,
};

const SETTINGS_CACHE_TTL_SEC = 60;
const settingsCacheKey = () => k('c', 'hs', 'settings');

// Fields that once existed and must never be read again: the commission, the
// learned re-ranker's `ranking` knobs and the "available now" weight. Stored
// copies are removed by migrations 06, 10 and 11.
const stripLegacy = ({ commissionPercent, ranking, ...rest }) => { // eslint-disable-line no-unused-vars
  if (rest.matchingWeights) {
    const { availability, ...weights } = rest.matchingWeights; // eslint-disable-line no-unused-vars
    return { ...rest, matchingWeights: weights };
  }
  return rest;
};

async function loadSettingsStrict() {
  const doc = await AdminSettings.findOne().lean();
  const hs = stripLegacy(doc && doc.homeservice ? doc.homeservice : {});
  return {
    ...DEFAULTS,
    ...hs,
    matchingWeights: { ...DEFAULTS.matchingWeights, ...(hs.matchingWeights || {}) },
  };
}

/**
 * The current settings.
 *
 * Uncached by default — payout minimums are read from here by
 * paymentService and earningsController, and money must never act on a stale
 * value. Hot read paths that only need ranking knobs (provider search) opt in
 * with `{ cached: true }`: a 60 s shared cache, invalidated on every admin
 * PATCH. A database error is never cached; it answers the defaults once.
 */
async function getHomeserviceSettings({ cached = false } = {}) {
  try {
    if (!cached) return await loadSettingsStrict();
    return await getOrSet(settingsCacheKey(), SETTINGS_CACHE_TTL_SEC, loadSettingsStrict);
  } catch (e) {
    return { ...DEFAULTS };
  }
}

async function updateHomeserviceSettings(patch) {
  let doc = await AdminSettings.findOne();
  if (!doc) {
    doc = new AdminSettings({});
  }
  const current = stripLegacy(doc.homeservice && doc.homeservice.toObject ? doc.homeservice.toObject() : doc.homeservice || {});
  doc.homeservice = {
    ...DEFAULTS,
    ...current,
    ...patch,
    matchingWeights: {
      ...DEFAULTS.matchingWeights,
      ...(current.matchingWeights || {}),
      ...(patch.matchingWeights || {}),
    },
  };
  doc.markModified('homeservice');
  await doc.save();
  await del(settingsCacheKey());
  return stripLegacy(doc.homeservice.toObject ? doc.homeservice.toObject() : doc.homeservice);
}

module.exports = { getHomeserviceSettings, updateHomeserviceSettings, DEFAULTS };
