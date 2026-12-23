import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { hashPassword } from '@/lib/auth';
import { hashInvitationToken } from '@/lib/user-invitations';
import { rateLimit } from '@/lib/rate-limit';

class InvitationAcceptanceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function POST(request: NextRequest) {
  try {
    const limitedResponse = rateLimit(request, {
      keyPrefix: 'users:accept-invite',
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (limitedResponse) return limitedResponse;

    const body = await request.json();
    const token = String(body.token || '');
    const password = String(body.password || '');

    if (!token || !password) {
      return NextResponse.json({ error: 'Invitation token and password are required' }, { status: 400 });
    }

    if (password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters long' }, { status: 400 });
    }

    const tokenHash = hashInvitationToken(token);
    const invitation = await prisma.userInvitation.findUnique({
      where: { tokenHash },
    });

    if (!invitation || invitation.role === 'STAFF' || invitation.status !== 'PENDING' || invitation.expiresAt < new Date()) {
      return NextResponse.json({ error: 'This invitation is invalid or has expired' }, { status: 400 });
    }

    if (invitation.role === 'TUTOR' && !invitation.targetTeacherId) {
      return NextResponse.json({ error: 'This tutor invitation is not linked to a tutor profile' }, { status: 409 });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: invitation.email },
      select: { id: true },
    });

    if (existingUser) {
      await prisma.userInvitation.update({
        where: { id: invitation.id },
        data: { status: 'REVOKED' },
      });

      return NextResponse.json({ error: 'A user with this email already exists' }, { status: 400 });
    }

    const hashedPassword = await hashPassword(password);

    const user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email: invitation.email,
          password: hashedPassword,
          firstName: invitation.firstName,
          lastName: invitation.lastName,
          role: invitation.role,
          isActive: true,
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await tx.userRoleAssignment.create({
        data: {
          userId: createdUser.id,
          roleSlug: invitation.role.toLowerCase(),
          grantedById: invitation.invitedById,
        },
      });

      if (invitation.role === 'TUTOR') {
        const linked = await tx.teacher.updateMany({
          where: {
            id: invitation.targetTeacherId as string,
            userId: null,
            status: 'ACTIVE',
          },
          data: { userId: createdUser.id },
        });
        if (linked.count !== 1) {
          throw new InvitationAcceptanceError(
            'This tutor profile is already linked or is no longer active',
            409
          );
        }
      }

      await tx.userInvitation.update({
        where: { id: invitation.id, status: 'PENDING', expiresAt: { gt: new Date() } },
        data: {
          status: 'ACCEPTED',
          acceptedAt: new Date(),
        },
      });

      return createdUser;
    });

    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    if (error instanceof InvitationAcceptanceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Accept invitation error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
