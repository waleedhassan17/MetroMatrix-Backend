/**
 * 11 — remove the learned provider-matching model (Dec 2026).
 *
 * Provider search used to have an optional second stage: an MLP trained
 * nightly on logged search impressions and served through TensorFlow.js. It
 * was not in the FYP proposal, and search is now ranked by distance, rating
 * and completion record only. This migration removes what the model left in
 * the database:
 *   - drops the sparse `rankingContext.searchId` index on hsbookings
 *     (scripts/sync-indexes.js never drops indexes);
 *   - unsets `rankingContext` on bookings;
 *   - unsets the `homeservice.ranking` settings (mode, blendAlpha, explorationBoost);
 *   - drops the `ml_model_artifacts` and `ml_search_impressions` collections;
 *   - archives registry rows with task `provider_matching`, so the admin model
 *     list shows them as history rather than as a live model.
 *
 * Idempotent: a missing index or collection is skipped, and only rows that
 * still need a change are updated. Rollback: none. The dropped collections
 * held training data and model weights that nothing reads any more.
 */
const { runMigration } = require('./lib');
const AdminSettings = require('../../src/models/AdminSettings');

const INDEX_NAME = 'rankingContext.searchId_1';
const DROPPED = ['ml_model_artifacts', 'ml_search_impressions'];

runMigration('11-remove-matching-model', async ({ dry, db, log }) => {
  const bookings = db.collection('hsbookings');

  let indexDropped = false;
  const indexes = await bookings.indexes().catch(() => []);
  if (indexes.some((i) => i.name === INDEX_NAME)) {
    if (!dry) await bookings.dropIndex(INDEX_NAME);
    indexDropped = true;
  }
  log(`index ${INDEX_NAME}: ${indexDropped ? 'dropped' : 'not present'}`);

  const withContext = await bookings.countDocuments({ rankingContext: { $exists: true } });
  if (!dry && withContext) {
    await bookings.updateMany({ rankingContext: { $exists: true } }, { $unset: { rankingContext: '' } });
  }
  log(`bookings with a ranking context: ${withContext}`);

  const settings = AdminSettings.collection;
  const withRanking = await settings.countDocuments({ 'homeservice.ranking': { $exists: true } });
  if (!dry && withRanking) {
    await settings.updateMany({ 'homeservice.ranking': { $exists: true } }, { $unset: { 'homeservice.ranking': '' } });
  }
  log(`settings documents with ranking knobs: ${withRanking}`);

  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const dropped = [];
  for (const name of DROPPED) {
    if (!existing.has(name)) continue;
    const rows = await db.collection(name).estimatedDocumentCount();
    if (!dry) await db.collection(name).drop();
    dropped.push(`${name} (${rows} rows)`);
  }
  log(`collections dropped: ${dropped.length ? dropped.join(', ') : 'none present'}`);

  const registry = db.collection('ml_model_registry');
  const live = await registry.countDocuments({ task: 'provider_matching', status: { $ne: 'archived' } });
  if (!dry && live) {
    await registry.updateMany(
      { task: 'provider_matching', status: { $ne: 'archived' } },
      { $set: { status: 'archived', archivedReason: 'Learned re-ranker removed (migration 11)', updatedAt: new Date() } }
    );
  }
  log(`provider_matching registry rows archived: ${live}`);

  return { indexDropped, bookings: withContext, settings: withRanking, collectionsDropped: dropped.length, archived: live };
}).catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
