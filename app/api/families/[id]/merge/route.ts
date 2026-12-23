import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { phoneKey } from '@/lib/phone-number';
import { guardianPhoneError, GuardianPhoneError } from '@/lib/guardian-phone';
import { getActiveSessionUser } from '@/lib/auth';
import { checkPermission, PERMISSIONS } from '@/lib/permissions';
import { familyInclude, primaryGuardianLegacyData } from '@/lib/family-server';

function guardianKey(guardian: { emailNormalized?: string | null; phone?: string | null; phoneCountryCode?: string | null }) {
  if (guardian.emailNormalized) return `email:${guardian.emailNormalized}`;
  const number = phoneKey(guardian.phone, guardian.phoneCountryCode);
  if (number) return `phone:${guardian.phoneCountryCode || 'NG'}:${number}`;
  return '';
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionUser = await getActiveSessionUser(request);
  if (!sessionUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    checkPermission(sessionUser.role, PERMISSIONS.MERGE_FAMILY);
  } catch (error: any) {
    if (error.message.includes('does not have permission')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }

  try {
    const { sourceFamilyId } = await request.json();
    const destinationFamilyId = id;

    if (!sourceFamilyId || sourceFamilyId === destinationFamilyId) {
      return NextResponse.json({ error: 'Choose a different source family to merge' }, { status: 400 });
    }

    const mergedFamily = await prisma.$transaction(async (tx) => {
      const destination = await tx.family.findUnique({
        where: { id: destinationFamilyId },
        include: { guardians: true },
      });
      const source = await tx.family.findUnique({
        where: { id: sourceFamilyId },
        include: { guardians: true },
      });

      if (!destination || !source) throw new Error('Family not found');

      if (destination.isArchived || source.isArchived) throw new Error('Only active families can merge');
      const existingKeys = new Set(destination.guardians.map(guardianKey).filter(Boolean));
      for (const guardian of source.guardians) {
        const key = guardianKey(guardian);
        if (key && existingKeys.has(key)) continue;
        if (guardianPhoneError(guardian.phone, guardian.phoneCountryCode)) {
          throw new GuardianPhoneError('Add a valid phone number to each guardian being copied before merging families.');
        }

        await tx.parentGuardian.create({
          data: {
            familyId: destinationFamilyId,
            firstName: guardian.firstName,
            lastName: guardian.lastName,
            email: guardian.email,
            emailNormalized: guardian.emailNormalized,
            phone: guardian.phone,
            phoneNormalized: phoneKey(guardian.phone, guardian.phoneCountryCode),
            phoneCountryCode: guardian.phoneCountryCode,
            relationship: guardian.relationship,
            isPrimary: false,
            isActive: guardian.isActive,
            // A merged household includes children this guardian has never been authorized to view.
            needsReview: true,
          },
        });
        if (key) existingKeys.add(key);
      }

      await tx.student.updateMany({
        where: { familyId: sourceFamilyId },
        data: { familyId: destinationFamilyId },
      });
      await tx.family.update({
        where: { id: sourceFamilyId },
        data: { isArchived: true },
      });

      const updatedDestination = await tx.family.findUnique({
        where: { id: destinationFamilyId },
        include: { guardians: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } },
      });
      const primary = updatedDestination?.guardians.find((guardian) => guardian.isPrimary && guardian.isActive);

      await tx.student.updateMany({
        where: { familyId: destinationFamilyId },
        data: primaryGuardianLegacyData(primary),
      });

      return tx.family.findUnique({
        where: { id: destinationFamilyId },
        include: familyInclude,
      });
    }, { isolationLevel: 'Serializable' });

    return NextResponse.json(mergedFamily);
  } catch (error) {
    if (error instanceof GuardianPhoneError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('Error merging families:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to merge families' },
      { status: 500 }
    );
  }
}
