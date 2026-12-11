import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { AUTH_COOKIE_NAME, generateToken, getActiveSessionUser, hashPassword } from '@/lib/auth';
import { MFA_CHALLENGE_COOKIE } from '@/lib/auth-response';
import { authenticator, decryptMfaSecret, hashOpaqueToken, recoveryHash } from '@/lib/mfa-crypto';
import { createMfaChallenge, verifyMfaChallenge } from '@/lib/mfa';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { GET as policies, PUT as updatePolicy } from '@/app/api/auth/mfa/policy/route';
import { enrollmentDeadline } from '@/lib/mfa-policy';
import { POST as manage, GET as status } from '@/app/api/auth/mfa/route';
import { POST as verify } from '@/app/api/auth/mfa/verify/route';
import { POST as resetPassword } from '@/app/api/auth/password-reset/complete/route';
import { hashPasswordResetToken } from '@/lib/password-resets';
import { requestSelfReset } from '@/lib/password-reset-service';
import { sendPasswordResetEmail } from '@/lib/email';

vi.mock('@/lib/email', () => ({
  sendPasswordResetEmail: vi.fn(async () => ({ success: true })),
  sendPasswordChangedEmail: vi.fn(async () => ({ success: false })),
}));

// Explicit opt-in: run only against a disposable LOCAL database, never staging/production.
const enabled = process.env.MFA_INTEGRATION_TESTS === '1';
let user: Awaited<ReturnType<typeof prisma.user.create>>;
let cookie = '';
let ip = 0;
const password = 'LocalMfaTesting123!';
function request(path: string, body?: object, cookies = cookie) {
  return new NextRequest(`http://localhost${path}`, { method: body ? 'POST' : 'GET', headers: { cookie: cookies, 'Content-Type': 'application/json', 'x-forwarded-for': `test-${++ip}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
async function enableMfa() {
  const response = await manage(request('/api/auth/mfa', { action: 'setup', password }));
  expect(response.status).toBe(200);
  const { secret } = await response.json();
  const result = await manage(request('/api/auth/mfa', { action: 'enable', code: authenticator(secret).generate() }));
  expect(result.status).toBe(200);
  cookie = `${AUTH_COOKIE_NAME}=${result.cookies.get(AUTH_COOKIE_NAME).value}`;
  user = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  return (await result.json()).recoveryCodes as string[];
}

describe.skipIf(!enabled)('MFA API and database integration', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL || '');
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('academy_mfa_test')) throw new Error('MFA tests require the isolated academy_mfa_test local database');
    vi.stubEnv('MFA_ENCRYPTION_KEY', 'c'.repeat(64)); vi.stubEnv('JWT_SECRET', 'test-only-mfa-jwt-secret');
  });
  beforeEach(async () => {
    vi.stubEnv('MFA_ENFORCE_AFTER', '');
    user = await prisma.user.create({ data: { email: `mfa-${Date.now()}-${ip}@example.test`, password: await hashPassword(password), firstName: 'MFA', lastName: 'Test', role: 'SUPERADMIN' } });
    cookie = `${AUTH_COOKIE_NAME}=${generateToken(user)}`;
  });
  afterAll(async () => { await prisma.user.deleteMany({ where: { email: { endsWith: '@example.test' }, firstName: 'MFA' } }); await prisma.$disconnect(); vi.unstubAllEnvs(); });

  it('limits reset requests, ignores unknown and disabled accounts, and consumes links once', async () => {
    vi.stubEnv('APP_URL', 'https://staging.example.test');
    const send = vi.mocked(sendPasswordResetEmail);
    send.mockClear();
    await requestSelfReset('missing@example.test');
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    await requestSelfReset(user.email);
    expect(send).not.toHaveBeenCalled();
    await prisma.user.update({ where: { id: user.id }, data: { isActive: true } });
    await Promise.all(Array.from({ length: 5 }, () => requestSelfReset(user.email.toUpperCase())));
    expect(send).toHaveBeenCalledTimes(3);
    const tokens = send.mock.calls.map(([args]) => {
      expect(args.resetUrl).toMatch(/^https:\/\/staging\.example\.test\/reset-password#token=/);
      return args.resetUrl.split('#token=')[1];
    });
    const submit = (token: string) => resetPassword(request('/api/auth/password-reset/complete', {
      token, password: 'ReplacementPassword123!',
    }, ''));
    await prisma.passwordResetToken.update({
      where: { tokenHash: hashPasswordResetToken(tokens[0]) }, data: { expiresAt: new Date(0) },
    });
    expect((await submit(tokens[0])).status).toBe(400);
    const responses = await Promise.all([submit(tokens[1]), submit(tokens[1])]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 400]);
    expect((await submit(tokens[2])).status).toBe(400);
    expect(await getActiveSessionUser(request('/api/auth/me'))).toBeNull();
    const logs = await prisma.emailLog.findMany({ where: { recipientEmail: user.email } });
    expect(logs).toHaveLength(4);
    for (const token of tokens) expect(JSON.stringify(logs)).not.toContain(token);
  });

  it('requires authentication and keeps password-only accounts working before rollout', async () => {
    expect((await manage(request('/api/auth/mfa', { action: 'setup', password }, ''))).status).toBe(401);
    const response = await login(request('/api/auth/login', { email: user.email, password }, ''));
    expect(response.status).toBe(200); expect(response.cookies.get(AUTH_COOKIE_NAME)?.value).toBeTruthy();
    expect((await response.json()).user.mfaSetupRequired).toBe(false);
  });
  it('enables only after code confirmation, encrypts the seed and invalidates previous sessions', async () => {
    const previous = cookie;
    const bad = await manage(request('/api/auth/mfa', { action: 'setup', password: 'wrong' }));
    expect(bad.status).toBe(400);
    const codes = await enableMfa();
    expect(user.mfaEnabledAt).toBeTruthy(); expect(user.tokenVersion).toBe(1);
    expect(user.mfaRecoveryHashes).toContain(recoveryHash(user.id, codes[0]));
    expect(user.mfaSecret).not.toContain(decryptMfaSecret(user.mfaSecret, user.id));
    expect(await getActiveSessionUser(request('/', undefined, previous))).toBeNull();
    expect(await getActiveSessionUser(request('/'))).not.toBeNull();
    const info = await (await status(request('/api/auth/mfa'))).json();
    expect(info.remainingRecoveryCodes).toBe(10); expect(info.secret).toBeUndefined();
  });
  it('withholds full access until a valid code and consumes challenges and recovery codes atomically', async () => {
    const codes = await enableMfa();
    const response = await login(request('/api/auth/login', { email: user.email, password }, ''));
    expect(await response.json()).toEqual({ mfaRequired: true });
    expect(response.cookies.get(AUTH_COOKIE_NAME)?.value).toBe('');
    const challenge = response.cookies.get(MFA_CHALLENGE_COOKIE).value;
    expect(await getActiveSessionUser(request('/', undefined, `${AUTH_COOKIE_NAME}=${challenge}`))).toBeNull();
    const results = await Promise.all([verifyMfaChallenge(challenge, codes[0]), verifyMfaChallenge(challenge, codes[0])]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const next = await createMfaChallenge(user);
    expect(await verifyMfaChallenge(next, codes[0])).toBeNull();
    const verified = await verify(request('/api/auth/mfa/verify', { code: codes[1] }, `${MFA_CHALLENGE_COOKIE}=${next}`));
    expect(verified.status).toBe(200); expect(verified.cookies.get(AUTH_COOKIE_NAME)?.value).toBeTruthy();
  });
  it('rejects replayed TOTP codes, expired challenges and challenges invalidated by password reset', async () => {
    const codes = await enableMfa();
    let challenge = await createMfaChallenge(user);
    const code = authenticator(decryptMfaSecret(user.mfaSecret, user.id)).generate();
    expect(await verifyMfaChallenge(challenge, code)).toBeNull();
    await prisma.mfaChallenge.update({ where: { tokenHash: hashOpaqueToken(challenge) }, data: { expiresAt: new Date(0) } });
    expect(await verifyMfaChallenge(challenge, codes[0])).toBeNull();
    challenge = await createMfaChallenge(user);
    const token = 'test-password-reset-token';
    await prisma.passwordResetToken.create({ data: { userId: user.id, requestedById: user.id, tokenHash: hashPasswordResetToken(token), expiresAt: new Date(Date.now() + 60000) } });
    expect((await resetPassword(request('/api/auth/password-reset/complete', { token, password: 'ReplacementPassword123!' }, ''))).status).toBe(200);
    expect(await verifyMfaChallenge(challenge, codes[0])).toBeNull();
    const response = await login(request('/api/auth/login', { email: user.email, password: 'ReplacementPassword123!' }, ''));
    expect((await response.json()).mfaRequired).toBe(true);
  });
  it('limits role changes to verified superadmins and enforces secondary roles on existing sessions', async () => {
    const path = '/api/auth/mfa/policy';
    const list = await (await policies(request(path))).json();
    const tutor = list.find(row => row.slug === 'tutor');
    const body = { slug: 'tutor', password, updatedAt: tutor.updatedAt, deadline: new Date(0).toISOString() };
    expect((await updatePolicy(request(path, body))).status).toBe(403);
    await enableMfa();
    expect((await updatePolicy(request(path, { ...body, password: 'wrong' }))).status).toBe(403);
    expect((await updatePolicy(request(path, { ...body, slug: 'parent' }))).status).toBe(400);
    const staff = await prisma.user.create({ data: { email: 'mfa-policy-staff@example.test', firstName: 'MFA', lastName: 'Staff', role: 'STAFF', password: user.password,
      assignedRoles: { create: { roleSlug: 'tutor' } } } });
    const staffCookie = AUTH_COOKIE_NAME + '=' + generateToken(staff);
    expect((await policies(request(path, undefined, staffCookie))).status).toBe(403);
    expect((await updatePolicy(request(path, body, staffCookie))).status).toBe(403);
    expect((await updatePolicy(request(path, body))).status).toBe(200);
    try {
      expect((await updatePolicy(request(path, body))).status).toBe(409);
      expect(await enrollmentDeadline(['staff'])).toBeNull();
      expect(await getActiveSessionUser(request('/', undefined, staffCookie))).toBeNull();
      expect((await getActiveSessionUser(request('/', undefined, staffCookie), true)).mfaSetupOnly).toBe(true);
      vi.stubEnv('MFA_ENFORCE_AFTER', '2030-01-01T00:00:00Z');
      expect(await enrollmentDeadline(['admin', 'tutor'])).toBe(body.deadline);
      expect((await updatePolicy(request(path, { ...body, slug: 'admin', deadline: '2031-01-01T00:00:00.000Z' }))).status).toBe(400);
    } finally {
      await prisma.role.update({ where: { slug: 'tutor' }, data: { mfaRequiredAt: null } });
    }
  });

  it('keeps attempt limits across new challenges', async () => {
    const codes = await enableMfa();
    let challenge = await createMfaChallenge(user);
    for (let i = 0; i < 8; i++) expect(await verifyMfaChallenge(challenge, 'invalid')).toBeNull();
    challenge = await createMfaChallenge(user);
    expect(await verifyMfaChallenge(challenge, codes[0])).toBeNull();
    await prisma.user.update({ where: { id: user.id }, data: { mfaAttemptWindow: new Date(Date.now() - 16 * 60000) } });
    expect(await verifyMfaChallenge(challenge, codes[0])).not.toBeNull();
  });
  it('revokes an outstanding second-factor challenge on logout', async () => {
    const codes = await enableMfa();
    const token = await createMfaChallenge(user);
    expect((await logout(request('/api/auth/logout', {}, `${MFA_CHALLENGE_COOKIE}=${token}`))).status).toBe(200);
    expect(await verifyMfaChallenge(token, codes[0])).toBeNull();
  });
  it('serializes the same TOTP across independent concurrent challenges', async () => {
    await enableMfa();
    await prisma.user.update({ where: { id: user.id }, data: { mfaLastStep: null } });
    const tokens = ['d'.repeat(64), 'e'.repeat(64)];
    await prisma.mfaChallenge.createMany({ data: tokens.map(token => ({ tokenHash: hashOpaqueToken(token), userId: user.id, tokenVersion: user.tokenVersion, expiresAt: new Date(Date.now() + 60000) })) });
    const code = authenticator(decryptMfaSecret(user.mfaSecret, user.id)).generate();
    const results = await Promise.all(tokens.map(token => verifyMfaChallenge(token, code)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await getActiveSessionUser(request('/', undefined, `${AUTH_COOKIE_NAME}=${generateToken(user)}`))).toBeNull();
  });
  it('keeps the existing authenticator until replacement is verified and rejects expired setup', async () => {
    const codes = await enableMfa();
    const original = user.mfaSecret;
    const replacement = await manage(request('/api/auth/mfa', { action: 'setup', password, code: codes[0] }));
    expect(replacement.status).toBe(200);
    const { secret } = await replacement.json();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).mfaSecret).toBe(original);
    expect((await manage(request('/api/auth/mfa', { action: 'enable', code: 'invalid' }))).status).toBe(400);
    const confirmed = await manage(request('/api/auth/mfa', { action: 'enable', code: authenticator(secret).generate() }));
    expect(confirmed.status).toBe(200);
    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.mfaSecret).not.toBe(original);
    expect(updated.mfaRecoveryHashes).not.toContain(recoveryHash(user.id, codes[1]));
    cookie = `${AUTH_COOKIE_NAME}=${confirmed.cookies.get(AUTH_COOKIE_NAME).value}`;
    const newCodes = (await confirmed.json()).recoveryCodes;
    await manage(request('/api/auth/mfa', { action: 'setup', password, code: newCodes[0] }));
    await prisma.user.update({ where: { id: user.id }, data: { mfaPendingExpiresAt: new Date(0) } });
    expect((await manage(request('/api/auth/mfa', { action: 'enable', code: authenticator(secret).generate() }))).status).toBe(400);
  });
  it('restricts unenrolled admins after the deadline but permits setup and blocks disabling mandatory MFA', async () => {
    vi.stubEnv('MFA_ENFORCE_AFTER', '2020-01-01T00:00:00Z');
    expect(await getActiveSessionUser(request('/'))).toBeNull();
    expect((await getActiveSessionUser(request('/', undefined), true)).mfaSetupOnly).toBe(true);
    const result = await login(request('/api/auth/login', { email: user.email, password }, ''));
    expect((await result.json()).user.mfaSetupRequired).toBe(true);
    cookie = `${AUTH_COOKIE_NAME}=${result.cookies.get(AUTH_COOKIE_NAME).value}`;
    const codes = await enableMfa();
    expect(await getActiveSessionUser(request('/'))).not.toBeNull();
    expect((await manage(request('/api/auth/mfa', { action: 'disable', password, code: codes[0] }))).status).toBe(400);
  });
  it('replaces recovery codes and supports disabling optional MFA with password plus proof', async () => {
    const codes = await enableMfa();
    const result = await manage(request('/api/auth/mfa', { action: 'regenerate', password, code: codes[0] }));
    expect(result.status).toBe(200);
    cookie = `${AUTH_COOKIE_NAME}=${result.cookies.get(AUTH_COOKIE_NAME).value}`;
    const fresh = (await result.json()).recoveryCodes;
    user = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(user.mfaRecoveryHashes).not.toContain(recoveryHash(user.id, codes[1]));
    const disabled = await manage(request('/api/auth/mfa', { action: 'disable', password, code: fresh[0] }));
    expect(disabled.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).mfaEnabledAt).toBeNull();
  });
});
