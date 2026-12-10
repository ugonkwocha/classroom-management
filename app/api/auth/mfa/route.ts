import { NextRequest, NextResponse } from 'next/server';
import QRCode from 'qrcode';
import prisma from '@/lib/prisma';
import { getActiveSessionUser, verifyPassword } from '@/lib/auth';
import { loginResponse } from '@/lib/auth-response';
import { auditMfa, consumeSecondFactor, reserveMfaAttempt, withMfaUser } from '@/lib/mfa';
import { authenticator, decryptMfaSecret, encryptMfaSecret, mfaDeadline, mfaKey, newMfaSecret, newRecoveryCodes, recoveryHash, requiresMfaEnrollment, validTotpStep } from '@/lib/mfa-crypto';
import { rateLimit } from '@/lib/rate-limit';

const noStore = { 'Cache-Control': 'no-store' };
const fail = (error: string, status = 400) => ({ error, status });

export async function GET(request: NextRequest) {
  const session = await getActiveSessionUser(request, true);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: session.userId } });
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let configured = true;
  try { mfaKey(); } catch { configured = false; }
  const events = await prisma.mfaAuditEvent.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, event: true, createdAt: true } });
  return NextResponse.json({
    enabled: !!user.mfaEnabledAt, enabledAt: user.mfaEnabledAt,
    remainingRecoveryCodes: user.mfaRecoveryHashes.length, configured,
    required: requiresMfaEnrollment(session.roleSlugs, false),
    enrollmentDeadline: session.roleSlugs.some(role => ['admin', 'superadmin'].includes(role)) ? mfaDeadline() : null,
    events,
  }, { headers: noStore });
}

export async function POST(request: NextRequest) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return NextResponse.json({ error: 'JSON required' }, { status: 415 });
  const session = await getActiveSessionUser(request, true);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const limited = rateLimit(request, { keyPrefix: `mfa:manage:${session.userId}`, limit: 15, windowMs: 15 * 60 * 1000 });
  if (limited) return limited;
  try {
    const body = await request.json();
    const action = String(body.action || '');
    if (!['setup', 'enable', 'disable', 'regenerate'].includes(action)) return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    const code = String(body.code || '').trim();
    const result = await withMfaUser(session.userId, async (tx, user) => {
      if ((session.tokenVersion || 0) !== user.tokenVersion) return fail('Please sign in again', 401);
      if (!await reserveMfaAttempt(tx, user)) return fail('Too many attempts. Please wait 15 minutes.', 429);
      if (action !== 'enable' && !await verifyPassword(String(body.password || ''), user.password)) {
        await auditMfa(tx, user.id, 'SECURITY_PASSWORD_FAILED');
        return fail('Incorrect current password');
      }
      if (action === 'setup') {
        if (user.mfaEnabledAt && !await consumeSecondFactor(tx, user, code)) return fail('Enter a fresh authenticator or unused recovery code to replace your authenticator');
        const secret = newMfaSecret();
        await tx.user.update({ where: { id: user.id }, data: {
          mfaPendingSecret: encryptMfaSecret(secret, user.id), mfaPendingExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
        } });
        await auditMfa(tx, user.id, 'SETUP_STARTED');
        return { secret, uri: authenticator(secret, user.email).toString() };
      }
      if (action === 'enable') {
        if (!user.mfaPendingSecret || !user.mfaPendingExpiresAt || user.mfaPendingExpiresAt <= new Date()) return fail('Setup has expired. Start setup again.');
        const step = validTotpStep(decryptMfaSecret(user.mfaPendingSecret, user.id), code, null);
        if (step === null) { await auditMfa(tx, user.id, 'SETUP_CODE_FAILED'); return fail('Incorrect authenticator code'); }
        const codes = newRecoveryCodes();
        const updated = await tx.user.update({ where: { id: user.id }, data: {
          mfaSecret: user.mfaPendingSecret, mfaPendingSecret: null, mfaPendingExpiresAt: null,
          mfaEnabledAt: new Date(), mfaLastStep: step, mfaRecoveryHashes: codes.map(value => recoveryHash(user.id, value)),
          tokenVersion: { increment: 1 }, mfaAttempts: 0, mfaAttemptWindow: null,
        } });
        await tx.mfaChallenge.deleteMany({ where: { userId: user.id } });
        await auditMfa(tx, user.id, user.mfaEnabledAt ? 'AUTHENTICATOR_REPLACED' : 'ENABLED');
        return { updated, codes };
      }
      if (!user.mfaEnabledAt) return fail('Two-factor authentication is not enabled');
      if (action === 'disable' && requiresMfaEnrollment(session.roleSlugs, false)) return fail('Two-factor authentication is required for your role. Contact the system operator for recovery.');
      if (!await consumeSecondFactor(tx, user, code)) {
        await auditMfa(tx, user.id, 'SECURITY_CODE_FAILED');
        return fail('Invalid or already-used authenticator or recovery code');
      }
      const codes = action === 'regenerate' ? newRecoveryCodes() : [];
      const updated = await tx.user.update({ where: { id: user.id }, data: {
        ...(action === 'disable' ? { mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null, mfaPendingSecret: null, mfaPendingExpiresAt: null } : {}),
        mfaRecoveryHashes: codes.map(value => recoveryHash(user.id, value)), tokenVersion: { increment: 1 },
      } });
      await tx.mfaChallenge.deleteMany({ where: { userId: user.id } });
      await auditMfa(tx, user.id, action === 'disable' ? 'DISABLED' : 'RECOVERY_CODES_REPLACED');
      return { updated, codes };
    });
    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status, headers: noStore });
    if ('secret' in result) return NextResponse.json({ secret: result.secret, qrCode: await QRCode.toDataURL(result.uri, { width: 240, margin: 4 }) }, { headers: noStore });
    const sessionResponse = await loginResponse(result.updated, !!result.updated.mfaEnabledAt);
    const response = NextResponse.json({ success: true, recoveryCodes: result.codes }, { headers: noStore });
    for (const cookie of sessionResponse.cookies.getAll()) response.cookies.set(cookie);
    return response;
  } catch {
    return NextResponse.json({ error: 'Two-factor setup is unavailable. Ask the system operator to check the encryption key configuration.' }, { status: 503, headers: noStore });
  }
}
