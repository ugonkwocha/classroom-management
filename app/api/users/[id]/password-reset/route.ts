import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { checkPermission, PERMISSIONS } from '@/lib/permissions';
import { requestReset } from '@/lib/password-reset-service';
import { canResetUserPassword } from '@/lib/password-resets';
import { rateLimit } from '@/lib/rate-limit';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const limitedResponse = rateLimit(request, {
      keyPrefix: 'users:send-password-reset',
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (limitedResponse) return limitedResponse;

    const sessionUser = await getActiveSessionUser(request);

    if (!sessionUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    checkPermission(sessionUser.role, PERMISSIONS.RESET_USER_PASSWORD);

    const [targetUser, requestedBy] = await Promise.all([
      prisma.user.findUnique({
        where: { id: id },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          isActive: true,
        },
      }),
      prisma.user.findUnique({
        where: { id: sessionUser.userId },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      }),
    ]);

    if (!targetUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    if (!requestedBy) {
      return NextResponse.json({ error: 'Requesting user not found' }, { status: 404 });
    }

    if (!targetUser.isActive) {
      return NextResponse.json({ error: 'Cannot send a reset link to an inactive user' }, { status: 400 });
    }

    if (!canResetUserPassword(sessionUser.role, targetUser.role)) {
      return NextResponse.json({ error: 'You cannot reset this user password' }, { status: 403 });
    }

    const emailDelivery = await requestReset(targetUser, {
      id: requestedBy.id,
      name: `${requestedBy.firstName} ${requestedBy.lastName}`.trim() || requestedBy.email,
    });
    if (!emailDelivery) {
      return NextResponse.json({ error: 'Reset unavailable. Check the account or try again in an hour.' }, { status: 429 });
    }
    return NextResponse.json({ success: true, emailDelivery });
  } catch (error: any) {
    if (error.message?.includes('does not have permission')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    console.error('Send password reset error:');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
