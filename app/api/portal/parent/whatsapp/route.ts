import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { AccessDeniedError, requireAnyRole } from '@/lib/access-control';
import { GuardianPhoneError } from '@/lib/guardian-phone';
import { whatsappChange, whatsappSelect } from '@/lib/whatsapp';

export async function PUT(request: NextRequest) {
  try {
    const user = await getActiveSessionUser(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.role !== 'PARENT') return NextResponse.json({ error: 'Switch workspaces first.' }, { status: 403 });
    await requireAnyRole(user.userId, ['parent']);
    const body = await request.json();
    if (!body || typeof body.guardianId !== 'string' || typeof body.updatedAt !== 'string' ||
      !body.whatsapp || Object.keys(body).some(key => !['guardianId', 'updatedAt', 'whatsapp'].includes(key))) {
      return NextResponse.json({ error: 'Invalid WhatsApp settings.' }, { status: 400 });
    }
    const result = await prisma.$transaction(async tx => {
      const where = {
        id: body.guardianId, userId: user.userId, isPrimary: true, isActive: true, needsReview: false, family: { isArchived: false },
      };
      const select = { updatedAt: true, whatsapp: { select: whatsappSelect } } as const;
      const current = await tx.parentGuardian.findFirst({
        where, select: { ...select, phone: true, phoneCountryCode: true },
      });
      if (!current) throw new AccessDeniedError('Guardian access was not found', 'NOT_FOUND');
      if (current.updatedAt.toISOString() !== body.updatedAt) return null;
      const change = whatsappChange(body.whatsapp, current, current.whatsapp, user.userId, 'PARENT');
      if (!change) return { updatedAt: current.updatedAt, whatsapp: current.whatsapp };
      // Keep parent and staff edits under the same optimistic concurrency check.
      return tx.parentGuardian.update({
        where: { ...where, updatedAt: current.updatedAt },
        data: { updatedAt: new Date(), whatsapp: { upsert: { create: change, update: change } } },
        select,
      });
    });
    if (!result) return NextResponse.json({ error: 'Your contact details changed. Refresh and try again.' }, { status: 409 });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AccessDeniedError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof GuardianPhoneError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Invalid settings.' }, { status: 400 });
    if (['P2025', 'P2034'].includes((error as { code?: string })?.code || '')) {
      return NextResponse.json({ error: 'Your contact details changed. Refresh and try again.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Unable to save WhatsApp settings.' }, { status: 500 });
  }
}
