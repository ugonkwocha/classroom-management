import { NextRequest, NextResponse } from 'next/server';
import { PrismaClient } from '@prisma/client';
import { getActiveSessionUser } from '@/lib/auth';
import { mfaDeadline } from '@/lib/mfa-crypto';

const prisma = new PrismaClient();

export async function GET(request: NextRequest) {
  try {
    const sessionUser = await getActiveSessionUser(request, true);

    if (!sessionUser) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: sessionUser.userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        mfaEnabledAt: true,
      },
    });

    if (!user) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      ...user,
      roleSlugs: sessionUser.roleSlugs,
      mfaSetupRequired: !!sessionUser.mfaSetupOnly,
      mfaEnrollmentDeadline: !user.mfaEnabledAt && sessionUser.roleSlugs.some(role => ['admin', 'superadmin'].includes(role)) ? mfaDeadline() : null,
    });
  } catch (error) {
    console.error('Get user error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  } finally {
    await prisma.$disconnect();
  }
}
