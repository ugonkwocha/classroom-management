import { randomBytes } from 'crypto';
import { Prisma, User } from '@prisma/client';
import prisma from '@/lib/prisma';
import { decryptMfaSecret, hashOpaqueToken, recoveryHash, validTotpStep } from '@/lib/mfa-crypto';

export const MFA_WINDOW_MS = 15 * 60 * 1000;
export const MFA_MAX_ATTEMPTS = 8;

// Row locks serialize verification across processes, preventing code/challenge reuse.
export async function withMfaUser<T>(userId: string, action: (tx: Prisma.TransactionClient, user: User) => Promise<T>) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user?.isActive) return null;
    return action(tx, user);
  }, { maxWait: 5000, timeout: 15000 });
}

export async function reserveMfaAttempt(tx: Prisma.TransactionClient, user: User) {
  const fresh = !user.mfaAttemptWindow || Date.now() - user.mfaAttemptWindow.getTime() >= MFA_WINDOW_MS;
  if (!fresh && user.mfaAttempts >= MFA_MAX_ATTEMPTS) return false;
  await tx.user.update({ where: { id: user.id }, data: {
    mfaAttempts: fresh ? 1 : user.mfaAttempts + 1,
    mfaAttemptWindow: fresh ? new Date() : user.mfaAttemptWindow,
  } });
  return true;
}

export async function auditMfa(tx: Prisma.TransactionClient, userId: string, event: string) {
  await tx.mfaAuditEvent.create({ data: { userId, event } });
}

export async function consumeSecondFactor(tx: Prisma.TransactionClient, user: User, code: string) {
  if (!user.mfaEnabledAt || !user.mfaSecret) return false;
  const normalized = code.trim();
  if (/^\d{6}$/.test(normalized)) {
    const step = validTotpStep(decryptMfaSecret(user.mfaSecret, user.id), normalized, user.mfaLastStep);
    if (step === null) return false;
    await tx.user.update({ where: { id: user.id }, data: { mfaLastStep: step, mfaAttempts: 0, mfaAttemptWindow: null } });
  } else {
    if (!/^[a-f0-9-\s]{20,30}$/i.test(normalized)) return false;
    const hash = recoveryHash(user.id, normalized);
    if (!user.mfaRecoveryHashes.includes(hash)) return false;
    await tx.user.update({ where: { id: user.id }, data: {
      mfaRecoveryHashes: user.mfaRecoveryHashes.filter(item => item !== hash), mfaAttempts: 0, mfaAttemptWindow: null,
    } });
    await auditMfa(tx, user.id, 'RECOVERY_CODE_USED');
  }
  return true;
}

export async function createMfaChallenge(user: User) {
  const token = randomBytes(32).toString('hex');
  await prisma.$transaction([
    prisma.mfaChallenge.deleteMany({ where: { OR: [{ userId: user.id }, { expiresAt: { lt: new Date() } }] } }),
    prisma.mfaChallenge.create({ data: { tokenHash: hashOpaqueToken(token), userId: user.id, tokenVersion: user.tokenVersion, expiresAt: new Date(Date.now() + 5 * 60 * 1000) } }),
  ]);
  return token;
}

export async function verifyMfaChallenge(token: string, code: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = hashOpaqueToken(token);
  const challenge = await prisma.mfaChallenge.findUnique({ where: { tokenHash } });
  if (!challenge) return null;
  return withMfaUser(challenge.userId, async (tx, user) => {
    const current = await tx.mfaChallenge.findUnique({ where: { tokenHash } });
    if (!current || current.expiresAt <= new Date() || current.tokenVersion !== user.tokenVersion) return null;
    if (!await reserveMfaAttempt(tx, user)) return null;
    if (!await consumeSecondFactor(tx, user, code)) {
      await auditMfa(tx, user.id, 'VERIFICATION_FAILED');
      return null;
    }
    await tx.mfaChallenge.delete({ where: { tokenHash } });
    await auditMfa(tx, user.id, 'LOGIN_VERIFIED');
    return user;
  });
}
