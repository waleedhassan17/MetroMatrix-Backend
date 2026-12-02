/**
 * Provider onboarding: document submission and status need the provider's own
 * token (open item 12 in docs/ADMIN_OPEN_ITEMS.md, now closed).
 *
 * Both endpoints used to identify the provider by an email in the request and
 * needed no token, so anyone who knew a verified provider's email could submit
 * documents for them or read their rejection reason.
 */
const { connect, clear, disconnect } = require('../../test/helpers/db');
const { createUser, createProvider } = require('../../test/helpers/factories');
const { api } = require('../../test/helpers/agent');
const { generateTokens } = require('../utils/generateToken');
const Provider = require('../models/Provider');

const bearer = (account, userType, extra = {}) =>
  `Bearer ${generateTokens(account._id, { userType, email: account.email, ...extra }).accessToken}`;

/** A provider who has verified their email and not yet submitted. */
const verifiedProvider = (overrides = {}) =>
  createProvider({
    providerType: 'pending',
    providerSubType: null,
    emailVerified: 'active',
    status: 'email_verified',
    onboardingStatus: 'pending_documents',
    ...overrides,
  });

const SUBMISSION = {
  providerType: 'home_service',
  providerSubType: 'cleaner',
  fullName: 'Nasreen Bibi',
  profession: 'Cleaner',
  experience: '4 years',
  city: 'Lahore',
  briefDescription: 'Home and kitchen cleaning',
};

beforeAll(connect);
afterAll(disconnect);
beforeEach(clear);

describe('POST /api/admin/provider-submissions', () => {
  it('refuses a request with no token (401) and changes nothing', async () => {
    const victim = await verifiedProvider();
    const res = await api().post('/api/admin/provider-submissions').send({ ...SUBMISSION, email: victim.email });
    expect(res.status).toBe(401);
    expect((await Provider.findById(victim._id).lean()).status).toBe('email_verified');
  });

  it('refuses a customer token (403)', async () => {
    const victim = await verifiedProvider();
    const user = await createUser();
    const res = await api()
      .post('/api/admin/provider-submissions')
      .set('Authorization', bearer(user, 'user'))
      .send({ ...SUBMISSION, email: victim.email });
    expect(res.status).toBe(403);
    expect((await Provider.findById(victim._id).lean()).status).toBe('email_verified');
  });

  it('submits for the provider the token belongs to, whatever email the body names', async () => {
    const me = await verifiedProvider();
    const someoneElse = await verifiedProvider();
    const res = await api()
      .post('/api/admin/provider-submissions')
      .set('Authorization', bearer(me, 'provider', { onboardingStatus: 'pending_documents' }))
      .send({ ...SUBMISSION, email: someoneElse.email });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, status: 'pending_review', submissionId: String(me._id) });

    const mine = await Provider.findById(me._id).lean();
    expect(mine).toMatchObject({ status: 'pending_review', onboardingStatus: 'pending_approval', providerSubType: 'cleaner' });
    expect((await Provider.findById(someoneElse._id).lean()).status).toBe('email_verified');
  });

  it('still refuses a provider whose email is not verified', async () => {
    const me = await verifiedProvider({ emailVerified: 'pending', status: 'pending_email_verification' });
    const res = await api()
      .post('/api/admin/provider-submissions')
      .set('Authorization', bearer(me, 'provider'))
      .send(SUBMISSION);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('EMAIL_NOT_VERIFIED');
  });

  it('refuses a refresh token used as an access token', async () => {
    const me = await verifiedProvider();
    const { refreshToken } = generateTokens(me._id, { userType: 'provider', email: me.email });
    const res = await api()
      .post('/api/admin/provider-submissions')
      .set('Authorization', `Bearer ${refreshToken}`)
      .send(SUBMISSION);
    expect(res.status).toBe(401);
  });
});

describe.each(['/api/provider/approval-status', '/api/providers/approval-status'])('GET %s', (path) => {
  it('refuses a request with no token (401): a rejection reason is never readable by email', async () => {
    const rejected = await verifiedProvider({ status: 'rejected', rejectionReason: 'ID card unreadable' });
    const res = await api().get(path).query({ email: rejected.email });
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('ID card unreadable');
  });

  it('answers the signed-in provider\'s own status, ignoring any email in the query', async () => {
    const me = await verifiedProvider({ status: 'pending_review' });
    const someoneElse = await verifiedProvider({ status: 'rejected', rejectionReason: 'Another reason' });
    const res = await api().get(path).query({ email: someoneElse.email }).set('Authorization', bearer(me, 'provider'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, status: 'pending_review' });
    expect(res.body.provider.email).toBe(me.email);
    expect(res.body.rejectionReason).toBeUndefined();
  });
});

describe('GET /api/admin/provider-submissions/check-status', () => {
  it('refuses a request with no token (401): a rejection reason is never readable by email', async () => {
    const rejected = await verifiedProvider({ status: 'rejected', rejectionReason: 'ID card unreadable' });
    const res = await api().get('/api/admin/provider-submissions/check-status').query({ email: rejected.email });
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('ID card unreadable');
  });

  it('answers the signed-in provider\'s own status, ignoring any email in the query', async () => {
    const me = await verifiedProvider({ status: 'rejected', rejectionReason: 'ID card unreadable' });
    const someoneElse = await verifiedProvider({ status: 'rejected', rejectionReason: 'Another reason' });
    const res = await api()
      .get('/api/admin/provider-submissions/check-status')
      .query({ email: someoneElse.email })
      .set('Authorization', bearer(me, 'provider'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, status: 'rejected', rejectionReason: 'ID card unreadable' });
    expect(res.body.provider.email).toBe(me.email);
  });
});

describe('email verification issues the onboarding token submission needs', () => {
  const crypto = require('crypto');
  const EmailVerification = require('../models/EmailVerification');

  const submitWith = (accessToken) =>
    api().post('/api/admin/provider-submissions').set('Authorization', `Bearer ${accessToken}`).send(SUBMISSION);

  it('POST /api/auth/provider/verify-email returns a limited provider token that can submit', async () => {
    const raw = crypto.randomBytes(20).toString('hex');
    const me = await createProvider({
      providerType: 'pending',
      providerSubType: null,
      emailVerificationToken: crypto.createHash('sha256').update(raw).digest('hex'),
      emailVerificationExpire: new Date(Date.now() + 3600000),
    });
    const res = await api().post('/api/auth/provider/verify-email').send({ token: raw });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, userType: 'provider', tokenType: 'LIMITED' });
    expect(typeof res.body.accessToken).toBe('string');
    expect((await Provider.findById(me._id).lean()).emailVerified).toBe('active');

    const submitted = await submitWith(res.body.accessToken);
    expect(submitted.status).toBe(200);
    expect((await Provider.findById(me._id).lean()).status).toBe('pending_review');
  });

  it('POST /api/auth/verify-email-token (provider) returns a token once the provider account exists', async () => {
    const me = await createProvider({ providerType: 'pending', providerSubType: null });
    await EmailVerification.create({
      email: me.email,
      token: 'verify-token-123',
      userType: 'provider',
      expiresAt: new Date(Date.now() + 3600000),
    });
    const res = await api().post('/api/auth/verify-email-token').send({ token: 'verify-token-123', userType: 'provider' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, emailVerified: true, userType: 'provider', tokenType: 'LIMITED' });

    const submitted = await submitWith(res.body.accessToken);
    expect(submitted.status).toBe(200);
  });
});
