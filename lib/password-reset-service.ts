import prisma from '@/lib/prisma';
import { withMfaUser as withLockedActiveUser } from '@/lib/mfa';
import { sendPasswordChangedEmail, sendPasswordResetEmail } from '@/lib/email';
import { logEmailDelivery } from '@/lib/email-logs';
import { buildPasswordResetUrl, createPasswordResetToken, hashPasswordResetToken, getPasswordResetExpiry } from '@/lib/password-resets';

type Account = { id: string; email: string; firstName: string; lastName: string; role: string };

async function deliver(user: Account, reset?: { url: string; expires: Date; admin?: { id: string; name: string } }) {
  const recipient = { email: user.email, name: (user.firstName + ' ' + user.lastName).trim() };
  const result = reset
    ? await sendPasswordResetEmail({
        recipient, requestedByName: reset.admin?.name, resetUrl: reset.url,
        expiresAt: reset.expires.toUTCString(),
      })
    : await sendPasswordChangedEmail(recipient);

  await logEmailDelivery({
    eventType: 'PASSWORD_RESET',
    recipientEmail: user.email, recipientName: recipient.name, recipientRole: user.role,
    subject: reset ? 'Reset your 9jacodekids Academy password' : 'Your 9jacodekids Academy password was changed',
    provider: result.provider, providerMessageId: result.messageId, success: result.success,
    triggeredById: reset?.admin?.id,
    payload: {
      targetUserId: user.id,
      action: !reset ? 'completed' : reset.admin ? 'admin-request' : 'self-request',
      expiresAt: reset?.expires.toISOString() ?? null,
      attemptedProviders: result.attemptedProviders || [],
    },
  });
  return { success: result.success, provider: result.provider,
    error: result.success ? undefined : 'Email delivery failed' };
}

export async function requestReset(user: Account, admin?: { id: string; name: string }) {
  const token = createPasswordResetToken();
  const url = buildPasswordResetUrl(token);
  const expires = await withLockedActiveUser(user.id, async (tx, current) => {
    if (current.email !== user.email || current.role !== user.role) return null;
    const count = await tx.passwordResetToken.count({
      where: { userId: user.id, createdAt: { gte: new Date(Date.now() - 3600_000) } },
    });
    if (count >= 3) return null;
    const expiresAt = getPasswordResetExpiry();
    // Keep previous links usable until redemption so unsolicited requests cannot lock the owner out.
    await tx.passwordResetToken.create({ data: {
      userId: user.id, requestedById: admin?.id ?? user.id,
      tokenHash: hashPasswordResetToken(token), expiresAt,
    } });
    return expiresAt;
  });
  return expires ? deliver(user, { url, expires, admin }) : null;
}

export async function requestSelfReset(email: string) {
  const matches = await prisma.user.findMany({
    where: { email: { equals: email, mode: 'insensitive' }, isActive: true },
    select: { id: true, email: true, role: true, firstName: true, lastName: true },
    take: 2,
  });
  if (matches.length === 1) await requestReset(matches[0]);
}

export async function notifyReset(user: Account) {
  try {
    await deliver(user);
  } catch {
    console.error('Password change notification failed');
  }
}
