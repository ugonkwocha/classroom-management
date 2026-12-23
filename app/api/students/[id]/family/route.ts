import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { checkPermission, PERMISSIONS } from '@/lib/permissions';
import { primaryGuardianLegacyData, studentFamilyInclude } from '@/lib/family-server';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionUser = await getActiveSessionUser(request);
  if (!sessionUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    checkPermission(sessionUser.role, PERMISSIONS.UPDATE_STUDENT);
  } catch (error: any) {
    if (error.message.includes('does not have permission')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }

  try {
    const { familyId, fromFamilyId } = await request.json();
    if (familyId !== null && (typeof familyId !== 'string' || !familyId.trim())) {
      return NextResponse.json({ error: 'Choose a destination family' }, { status: 400 });
    }
    return await prisma.$transaction(async tx => {
      const student = await tx.student.findUnique({ where: { id } });
      if (!student) return NextResponse.json({ error: 'Student not found' }, { status: 404 });
      if (student.familyId !== fromFamilyId) {
        return NextResponse.json({ error: 'Family link changed. Reload the student.' }, { status: 409 });
      }
      const family = familyId ? await tx.family.findUnique({
        where: { id: familyId }, include: { guardians: true },
      }) : null;
      if (familyId && (!family || family.isArchived)) {
        return NextResponse.json({ error: 'Select an active family' }, { status: 409 });
      }
      const primary = family?.guardians.find(g => g.isPrimary && g.isActive);
      const updated = await tx.student.update({
        where: { id, familyId: student.familyId },
        data: { familyId, ...primaryGuardianLegacyData(primary) },
        include: {
          ...studentFamilyInclude,
          enrollments: { include: { class: true, program: true } },
          courseHistory: true,
        },
      });
      return NextResponse.json(updated);
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    console.error('Error updating student family:', error);
    return NextResponse.json({ error: 'Failed to update student family' }, { status: 500 });
  }
}
