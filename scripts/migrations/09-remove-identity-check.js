/**
 * 09 — remove the doorstep identity check (Dec 2026).
 *
 * The 6-digit doorstep code (POST /bookings/:id/verify-identity and
 * POST /provider/jobs/:jobId/identity-token) is gone: the FYP-II report does
 * not describe it and the booking flow stays simpler without it. This unsets
 * `identityCheck` from every home-service booking that still carries one. The
 * field held only a hashed, short-lived code and its timestamps, so nothing of
 * value is lost.
 *
 * Idempotent: only bookings that still have the field are touched. Rollback:
 * none needed. The previous release treats a missing identityCheck as "no code
 * issued yet".
 */
const { runMigration } = require('./lib');

runMigration('09-remove-identity-check', async ({ dry, db, log }) => {
  const bookings = db.collection('hsbookings');
  const filter = { identityCheck: { $exists: true } };
  const count = await bookings.countDocuments(filter);
  if (!dry && count) {
    await bookings.updateMany(filter, { $unset: { identityCheck: '' } });
  }
  log(`bookings with an identity check: ${count}`);
  return { bookings: count };
}).catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
