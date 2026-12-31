import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getActiveSessionUser } from './auth';
import { reviewEnabled } from './admissions-review-environment';
import { rateLimit } from './rate-limit';
import { GuardianPhoneError } from './guardian-phone';
import { createParentAccessToken, getParentAccessExpiry, hashParentAccessToken } from './parent-access';
import { sendRegistrationAccessEmail } from './email';
import { RegistrationError, auditRegistration, ensure, recordInclude, type Tx } from './admission-registration';
import prisma from './prisma';

export const REGISTRATION_COOKIE = 'academy_registration';
export const sessionSeconds = 3600;
export const cookieSettings = {
  path: '/api/registration', sameSite: 'strict' as const, httpOnly: true, secure: process.env.NODE_ENV === 'production',
};
export const json = (data: object, status = 200) => NextResponse.json(data, { status,
  headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
export const expired = 'Access unavailable. Sign in to your family portal or request a new link from Admissions.';

export async function boundary(req: NextRequest, work: () => Promise<NextResponse>) {
  if (!reviewEnabled()) return json({ error: 'Unavailable.' }, 404);
  try {
    if (req.method !== 'GET') {
      ensure(req.headers.get('content-type')?.split(';')[0] === 'application/json' &&
        !['same-site','cross-site'].includes(req.headers.get('sec-fetch-site') || ''), 'Invalid request.', 403);
      ensure(Number(req.headers.get('content-length') || 0) <= 65536, 'Registration too large.', 413);
    }
    return await work();
  } catch (e) {
    if (e instanceof RegistrationError) return json({ error: e.message }, e.status);
    if (e instanceof GuardianPhoneError) return json({ error: e.message }, 400);
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      return json({ error: 'A registration already covers this learner and batch. Check the existing registration.' }, 409);
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034')
      return json({ error: 'Someone else updated this registration. Refresh and try again.' }, 409);
    return json({ error: 'Unable to open or save this registration. Please try again.' }, 500);
  }
}

export async function bodyOf(req: NextRequest) {
  const raw = await req.text();
  ensure(raw.length <= 65536, 'Registration too large.', 413);
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* Respond without echoing the request. */ }
  throw new RegistrationError('Invalid registration request.', 400);
}

export async function staff(req: NextRequest) {
  const actor = await getActiveSessionUser(req);
  ensure(actor, 'Sign in again.', 401);
  ensure(['SUPERADMIN', 'ADMIN', 'CUSTOMER_SUPPORT'].includes(actor.role), 'Access denied.', 403);
  return actor;
}

export async function registrationRecord(tx: Tx, id: string) {
  ensure(typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id), expired, 403);
  const row = await tx.admissionRegistration.findUnique({ where: { id }, include: recordInclude });
  ensure(row && !row.archivedAt, expired, 403);
  return row;
}

// Delivery is an explicit staff action. No secret is returned to the desk.
// Only a committed link is sent, and a failed send invalidates that link alone.
export async function sendAccess(req: NextRequest, id: string, actorId: string) {
  const limited = rateLimit(req, { keyPrefix: 'reg-mail:' + actorId, limit: 15, windowMs: 600000 });
  if (limited) return limited;
  const token = createParentAccessToken();
  const linkHash = hashParentAccessToken(token);
  const email = await prisma.$transaction(async tx => {
    const row = await registrationRecord(tx, id);
    ensure(!row.isExample && !row.guardianId && !row.familyId && !row.revokedAt, 'Check the registration before sending a link.');
    const sent = await tx.admissionRegistration.updateMany({
      where: { id, guardianId: null, revokedAt: null,
        OR: [{ lastSentAt: null }, { lastSentAt: { lt: new Date(Date.now() - 60000) } }] },
      data: { linkHash, linkExpiresAt: getParentAccessExpiry(), lastSentAt: new Date() },
    });
    ensure(sent.count, 'Wait one minute before sending another link.', 429);
    await auditRegistration(tx, id, actorId, 'Verification link requested');
    return row.email;
  });
  const origin = process.env.ADMISSIONS_REVIEW === 'local'
    ? 'http://localhost:' + (req.nextUrl.port || '3000') : 'https://staging.9jacodekids.com';
  const delivered = await sendRegistrationAccessEmail(email, origin + '/registration/' + id + '#' + token).catch(() => null);
  if (!delivered?.success) {
    await prisma.admissionRegistration.updateMany({ where: { id, linkHash },
      data: { linkHash: null, linkExpiresAt: null, lastSentAt: null } });
    throw new RegistrationError('Registration saved. Email delivery failed. Check the address and try again.', 502);
  }
  return json({ sent: true });
}

export async function redeemAccess(req: NextRequest, id: string, token: unknown) {
  const limited = rateLimit(req, { keyPrefix: 'reg-verify', limit: 20, windowMs: 600000 });
  if (limited) return limited;
  ensure(typeof token === 'string' && /^[\w-]{43}$/.test(token) && typeof id === 'string', expired, 403);
  const session = createParentAccessToken();
  await prisma.$transaction(async tx => {
    const now = new Date();
    const used = await tx.admissionRegistration.updateMany({
      where: { id, linkHash: hashParentAccessToken(token), linkExpiresAt: { gt: now }, revokedAt: null, archivedAt: null, isExample: false,
        guardianId: null, familyId: null },
      data: { verifiedAt: now, linkHash: null, linkExpiresAt: null, sessionHash: hashParentAccessToken(session),
        sessionEndsAt: new Date(now.getTime() + sessionSeconds * 1000) },
    });
    ensure(used.count === 1, expired, 403);
    await auditRegistration(tx, id, 'registration:' + id, 'Email verified');
  });
  const response = json({ verified: true });
  response.cookies.set(REGISTRATION_COOKIE, session, { ...cookieSettings, maxAge: sessionSeconds });
  return response;
}
