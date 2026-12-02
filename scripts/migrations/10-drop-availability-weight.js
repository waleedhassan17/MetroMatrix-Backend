/**
 * 10 — rank provider search by distance, rating and completion record only (Dec 2026).
 *
 * The matching score used to have a fourth term, "available now" (online,
 * recently seen, inside working hours). The FYP-II report describes only
 * distance (D), rating (R) and completion record (Q), and the code now does
 * the same. This unsets the stored `homeservice.matchingWeights.availability`.
 *
 * Settings that never stored a quality weight get the new default (0.2), so an
 * old document is not left ranking by distance and rating alone. A stored
 * quality weight is kept. Weights are normalised by their sum at query time,
 * so the three remaining weights never need to add up to 1 exactly.
 *
 * Idempotent: only a settings document that still has the field is touched.
 * Rollback: none needed. The previous release reads a missing availability
 * weight as 0.
 */
const { runMigration } = require('./lib');
const AdminSettings = require('../../src/models/AdminSettings');

runMigration('10-drop-availability-weight', async ({ dry, log }) => {
  const settings = AdminSettings.collection;
  const withField = await settings.countDocuments({ 'homeservice.matchingWeights.availability': { $exists: true } });
  const withoutQuality = await settings.countDocuments({
    'homeservice.matchingWeights': { $exists: true },
    'homeservice.matchingWeights.quality': { $exists: false },
  });
  if (!dry) {
    if (withField) {
      await settings.updateMany(
        { 'homeservice.matchingWeights.availability': { $exists: true } },
        { $unset: { 'homeservice.matchingWeights.availability': '' } }
      );
    }
    if (withoutQuality) {
      await settings.updateMany(
        { 'homeservice.matchingWeights': { $exists: true }, 'homeservice.matchingWeights.quality': { $exists: false } },
        { $set: { 'homeservice.matchingWeights.quality': 0.2 } }
      );
    }
  }
  log(`settings documents with an availability weight: ${withField}`);
  log(`settings documents given the default quality weight: ${withoutQuality}`);
  return { availabilityRemoved: withField, qualityDefaulted: withoutQuality };
}).catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
