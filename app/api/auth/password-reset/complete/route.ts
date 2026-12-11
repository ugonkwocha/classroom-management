import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { hashPassword } from '@/lib/auth';
import { notifyReset } from '@/lib/password-reset-service';
import { withMfaUser as withLockedActiveUser } from '@/lib/mfa';
import { hashPasswordResetToken, RESET_WINDOW_MS } from '@/lib/password-resets';
import { rateLimit } from '@/lib/rate-limit';

export async function POST(request: NextRequest) {
  try {
    const limitedResponse = rateLimit(request, {
      keyPrefix: 'auth:password-reset-complete',
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (limitedResponse) return limitedResponse;

    const body = await request.json();
    const token = String(body.token || '');
    const password = String(body.password || '');

    if (!token || !password) {
      return NextResponse.json({ error: 'Password reset token and password are required' }, { status: 400 });
    }

    if (Buffer.byteLength(password) > 72) {
      return NextResponse.json({ error: 'Password exceeds the 72-byte limit.' }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters long' }, { status: 400 });
    }

    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashPasswordResetToken(token) },
      include: {
        user: {
          select: {
            id: true,
            isActive: true,
          },
        },
      },
    });

    if (!resetToken || resetToken.usedAt || resetToken.expiresAt <= new Date() || resetToken.createdAt.getTime() <= Date.now() - RESET_WINDOW_MS || !resetToken.user.isActive) {
      return NextResponse.json({ error: 'This password reset link is invalid or has expired' }, { status: 400 });
    }

    const hashedPassword = await hashPassword(password);

    const changed = await withLockedActiveUser(resetToken.userId, async (tx, user) => {
      const now = new Date();
      const claimed = await tx.passwordResetToken.updateMany({
        where: {
          id: resetToken.id, userId: user.id, usedAt: null, expiresAt: { gt: now },
          createdAt: { gt: new Date(now.getTime() - RESET_WINDOW_MS) },
        },
        data: { usedAt: now },
      });
      if (!claimed.count) return null;
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null }, data: { usedAt: now },
      });
      await tx.mfaChallenge.deleteMany({ where: { userId: user.id } });
      return tx.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword, tokenVersion: { increment: 1 },
          mfaPendingSecret: null, mfaPendingExpiresAt: null,
        },
        select: { id: true, email: true, firstName: true, lastName: true, role: true },
      });
    });
    if (!changed) {
      return NextResponse.json({ error: 'This password reset link is invalid or has expired' }, { status: 400 });
    }
    await notifyReset(changed);
    return NextResponse.json({ success: true });
  } catch {
    console.error('Complete password reset error:');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
