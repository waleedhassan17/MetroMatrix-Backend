/**
 * Doctor auto-confirm, end to end through the API (FYP-II report).
 *
 * The doctor's "Approve bookings automatically" switch decides whether a new
 * appointment starts as `confirmed` or `pending`. These tests book real
 * appointments against the in-memory replica set and check:
 *   - off → pending, on → confirmed;
 *   - flipping the switch is a booking setting: it never regenerates slots;
 *   - the patient's inbox row and push say "confirmed" or "request received";
 *   - payment, cancellation and refund work the same either way.
 */
jest.mock('../../../sockets', () => ({
  emitToRoom: jest.fn(),
  emitToBooking: jest.fn(),
  emitToUser: jest.fn(),
  pushToUser: jest.fn().mockResolvedValue(true),
}));

const { connect, clear, disconnect } = require('../../../../test/helpers/db');
const { createUser, createProvider } = require('../../../../test/helpers/factories');
const { api } = require('../../../../test/helpers/agent');
const { generateTokens } = require('../../../utils/generateToken');
const sockets = require('../../../sockets');
const Wallet = require('../../../models/Wallet');
const WalletService = require('../../../services/walletService');
const Doctor = require('../models/Doctor');
const Slot = require('../models/Slot');
const Appointment = require('../models/Appointment');
const HCNotification = require('../models/HCNotification');

const HOUR = 3600000;
const FEE = 2000;
const bearer = (account, userType) => `Bearer ${generateTokens(account._id, { userType, email: account.email }).accessToken}`;

let patient;
let patientAuth;
let doctorProvider;
let doctorAuth;
let doctor;

beforeAll(async () => {
  await connect();
  // Every collection and index must exist before the first booking: building
  // one while the booking transaction runs is a write conflict, which the
  // controller (rightly) answers as SLOT_TAKEN.
  const WalletTransaction = require('../../../models/WalletTransaction');
  const User = require('../../../models/User');
  const Provider = require('../../../models/Provider');
  for (const model of [Appointment, Slot, Doctor, HCNotification, Wallet, WalletTransaction, User, Provider]) {
    await model.createCollection().catch(() => {}); // already there is fine
    await model.init();
  }
});
afterAll(disconnect);
beforeEach(async () => {
  await clear();
  jest.clearAllMocks();
  patient = await createUser();
  patientAuth = bearer(patient, 'user');
  // Top up whichever wallet the payment will find.
  await WalletService.getOrCreateWallet(patient._id, 'User');
  await Wallet.updateMany({ owner: patient._id, ownerType: 'User' }, { $set: { balance: 20000 } });
  doctorProvider = await createProvider({ providerType: 'doctor', providerSubType: null });
  doctorAuth = bearer(doctorProvider, 'provider');
  doctor = await Doctor.create({
    providerId: doctorProvider._id,
    verificationStatus: 'verified',
    isActive: true,
    consultationFee: FEE,
    autoConfirm: false,
  });
});

/** A bookable in-clinic slot `hoursAhead` from now, at a whole half hour (PKT wall clock). */
let slotSeq = 0;
async function slotIn(hoursAhead) {
  slotSeq += 1;
  const start = new Date(Math.ceil((Date.now() + hoursAhead * HOUR) / (30 * 60000)) * 30 * 60000 + slotSeq * 60 * 60000);
  const end = new Date(start.getTime() + 30 * 60000);
  const wall = (d) => new Date(d.getTime() + 5 * HOUR); // Asia/Karachi, no DST
  const hhmm = (d) => wall(d).toISOString().slice(11, 16);
  const dateKey = wall(start).toISOString().slice(0, 10);
  return Slot.create({
    doctorId: doctor._id,
    date: new Date(`${dateKey}T00:00:00+05:00`),
    dateKey,
    startTime: hhmm(start),
    endTime: hhmm(end),
    startUtc: start,
    endUtc: end,
    clinicTimezone: 'Asia/Karachi',
    type: 'in-clinic',
    status: 'available',
    maxPatients: 1,
  });
}

async function book(slot) {
  return api()
    .post('/api/v1/healthcare/appointments')
    .set('Authorization', patientAuth)
    .send({
      slotId: String(slot._id),
      doctorId: String(doctor._id),
      type: 'in-clinic',
      patientInfo: { name: 'Ayesha Khan', phone: '03001234567', age: 31, gender: 'female' },
      symptoms: 'Follow-up',
    });
}

const setAutoConfirm = (value) =>
  api()
    .patch('/api/v1/healthcare/doctors/me/availability/settings')
    .set('Authorization', doctorAuth)
    .send({ autoConfirm: value });

const statusOf = (res) => (res.body.data && (res.body.data.status || (res.body.data.appointment && res.body.data.appointment.status))) || null;
const idOf = (res) => {
  const d = res.body.data || {};
  return String(d._id || d.id || (d.appointment && (d.appointment._id || d.appointment.id)));
};

describe('doctor auto-confirm', () => {
  it('with the setting off, a new appointment is pending', async () => {
    const res = await book(await slotIn(72));
    if (res.status !== 201) throw new Error(`booking ${res.status}: ${JSON.stringify(res.body)}`);
    expect(statusOf(res)).toBe('pending');
    expect((await Appointment.findById(idOf(res)).lean()).status).toBe('pending');
  });

  it('with the setting on, a new appointment is confirmed', async () => {
    const toggled = await setAutoConfirm(true);
    expect(toggled.status).toBe(200);
    expect(toggled.body.data.settings.autoConfirm).toBe(true);

    const res = await book(await slotIn(72));
    if (res.status !== 201) throw new Error(`booking ${res.status}: ${JSON.stringify(res.body)}`);
    expect(statusOf(res)).toBe('confirmed');
    expect((await Appointment.findById(idOf(res)).lean()).status).toBe('confirmed');
  });

  it('switching the setting does not regenerate or touch any slot', async () => {
    await slotIn(48);
    await slotIn(72);
    const before = await Slot.find({ doctorId: doctor._id }).sort({ _id: 1 }).lean();
    const versionBefore = (await Doctor.findById(doctor._id).lean()).availabilityVersion;

    expect((await setAutoConfirm(true)).status).toBe(200);
    expect((await setAutoConfirm(false)).status).toBe(200);

    const after = await Slot.find({ doctorId: doctor._id }).sort({ _id: 1 }).lean();
    expect(after.map((s) => [String(s._id), s.status, String(s.updatedAt)])).toEqual(
      before.map((s) => [String(s._id), s.status, String(s.updatedAt)])
    );
    expect((await Doctor.findById(doctor._id).lean()).availabilityVersion).toEqual(versionBefore);
  });

  it('refuses to change slot-affecting settings through the auto-confirm switch', async () => {
    const res = await api()
      .patch('/api/v1/healthcare/doctors/me/availability/settings')
      .set('Authorization', doctorAuth)
      .send({ autoConfirm: true, slotDuration: 15 });
    expect(res.status).toBe(400);
    expect((await Doctor.findById(doctor._id).lean()).autoConfirm).toBe(false);
  });

  it.each([
    [false, 'Your appointment request has been received'],
    [true, 'Your appointment is confirmed.'],
  ])('autoConfirm=%s: the patient gets the matching message and push', async (on, text) => {
    if (on) await setAutoConfirm(true);
    const res = await book(await slotIn(72));
    if (res.status !== 201) throw new Error(`booking ${res.status}: ${JSON.stringify(res.body)}`);

    const inbox = await HCNotification.find({ userId: patient._id, type: 'appointment_booked' }).lean();
    expect(inbox).toHaveLength(1);
    expect(inbox[0].message).toContain(text);

    const pushes = sockets.pushToUser.mock.calls.filter(([to]) => String(to) === String(patient._id));
    expect(pushes).toHaveLength(1);
    expect(pushes[0][1]).toBe('user');
    expect(pushes[0][2]).toMatchObject({ type: 'appointment_update', body: expect.stringContaining(text) });
  });

  it.each([false, true])('autoConfirm=%s: payment, cancellation and refund behave the same', async (on) => {
    if (on) await setAutoConfirm(true);

    // Paid, then cancelled well before the window: full refund.
    const early = await book(await slotIn(72));
    expect({ status: early.status, body: early.body }).toMatchObject({ status: 201 });
    const earlyId = idOf(early);
    const paid = await api().post(`/api/v1/healthcare/appointments/${earlyId}/pay`).set('Authorization', patientAuth).send({ method: 'wallet' });
    expect(paid.status).toBe(200);
    expect(paid.body.data.payment.status).toBe('paid');
    const again = await api().post(`/api/v1/healthcare/appointments/${earlyId}/pay`).set('Authorization', patientAuth).send({ method: 'wallet' });
    expect(again.status).toBe(400);

    const cancelled = await api()
      .patch(`/api/v1/healthcare/appointments/${earlyId}/cancel`)
      .set('Authorization', patientAuth)
      .send({ reason: 'Plans changed' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.refunded).toBe(FEE);
    const earlyAfter = await Appointment.findById(earlyId).lean();
    expect(earlyAfter.status).toBe('cancelled');
    expect(earlyAfter.payment.status).toBe('refunded');

    // The slot goes back on offer.
    expect((await Slot.findById(earlyAfter.slotId).lean()).status).toBe('available');
  });
});
