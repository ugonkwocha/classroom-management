import { whatsappChange, whatsappSelect } from './whatsapp';
import prisma from '@/lib/prisma';
import { requireGuardianPhone, requirePrimaryGuardianPhone } from './guardian-phone';
import { phoneKey } from './phone-number';
import { buildFamilyDisplayName, normalizeEmail } from '@/lib/family-utils';

type GuardianInput = {
  id?: string;
  firstName?: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  phoneCountryCode?: string | null;
  relationship?: 'PARENT' | 'MOTHER' | 'FATHER' | 'GUARDIAN' | 'OTHER';
  isPrimary?: boolean;
  isActive?: boolean;
  needsReview?: boolean;
};

// A household with a payment, account or open review is not an empty record.
export const emptyFamilyFilter = {
  isArchived: false,
  students: { none: {} },
  guardians: { none: { OR: [{ userId: { not: null } }, { needsReview: true }] } },
  confirmedRegistrationImports: { none: {} },
  paymentRecords: { none: {} },
};

export const familyInclude = {
  guardians: {
    include: { whatsapp: { select: whatsappSelect } },
    orderBy: [
      { isPrimary: 'desc' as const },
      { createdAt: 'asc' as const },
    ],
  },
  students: {
    include: {
      enrollments: {
        include: {
          class: true,
          program: true,
        },
      },
      courseHistory: true,
    },
    orderBy: [
      { lastName: 'asc' as const },
      { firstName: 'asc' as const },
    ],
  },
};

export const studentFamilyInclude = {
  family: {
    include: {
      guardians: {
        orderBy: [
          { isPrimary: 'desc' as const },
          { createdAt: 'asc' as const },
        ],
      },
    },
  },
};

export function getPrimaryGuardian<T extends { guardians?: GuardianInput[] }>(family?: T | null) {
  return family?.guardians?.find((guardian) => guardian.isPrimary && guardian.isActive !== false)
    || family?.guardians?.find((guardian) => guardian.isActive !== false)
    || null;
}

export function normalizeGuardianInput(guardian: GuardianInput) {
  const email = guardian.email?.trim() || null;
  const phone = guardian.phone?.trim() || null;
  const phoneCountryCode = phone ? (guardian.phoneCountryCode || 'NG').toUpperCase() : null;
  return {
    firstName: guardian.firstName?.trim() || 'Parent',
    lastName: guardian.lastName?.trim() || 'Guardian',
    email,
    emailNormalized: email ? normalizeEmail(email) : null,
    phone,
    phoneNormalized: phoneKey(phone, phoneCountryCode) || null,
    phoneCountryCode,
    relationship: guardian.relationship || 'PARENT',
    isPrimary: guardian.isPrimary ?? false,
    isActive: guardian.isActive ?? true,
    needsReview: guardian.needsReview ?? false,
  };
}

// Old records can be read without a phone. Require a valid number on every profile write.
export function guardianForSave(guardian: GuardianInput) {
  requireGuardianPhone(guardian);
  return normalizeGuardianInput(guardian);
}

export function guardianForCreate(guardian: GuardianInput & { whatsapp?: unknown }, recordedById: string) {
  const data = guardianForSave(guardian);
  const preference = whatsappChange(guardian.whatsapp, data, null, recordedById, 'STAFF');
  return { ...data, ...(preference ? { whatsapp: { create: preference } } : {}) };
}

export function primaryGuardianLegacyData(guardian: GuardianInput | null | undefined) {
  if (guardian?.needsReview || guardian?.isActive === false) guardian = null;
  return {
    parentEmail: guardian?.email || null,
    parentPhone: guardian?.phone || null,
    parentPhoneCountryCode: guardian?.phone ? guardian.phoneCountryCode || 'NG' : null,
  };
}

export async function ensureFamilyForStudentInput(data: any, tx: typeof prisma = prisma, recordedById = '') {
  if (data.familyId) {
    const family = await tx.family.findUnique({
      where: { id: data.familyId },
      include: { guardians: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } },
    });

    if (!family || family.isArchived) {
      throw new Error('Selected family was not found');
    }

    requirePrimaryGuardianPhone(family.guardians);
    return family;
  }

  const guardianInput = {
    firstName: data.parentFirstName,
    lastName: data.parentLastName,
    email: data.parentEmail,
    phone: data.parentPhone,
    phoneCountryCode: data.parentPhoneCountryCode,
    whatsapp: data.parentWhatsApp,
    relationship: data.parentRelationship || 'PARENT',
    isPrimary: true,
    isActive: true,
    needsReview: false,
  };

  if (!guardianInput.firstName?.trim() || !guardianInput.lastName?.trim()) {
    throw new Error('Parent/guardian first and last name are required');
  }

  const guardianData = guardianForCreate(guardianInput, recordedById);

  const family = await tx.family.create({
    data: {
      displayName: data.familyDisplayName?.trim()
        || buildFamilyDisplayName(data.lastName, guardianData.lastName),
      guardians: {
        create: {
          ...guardianData,
          isPrimary: true,
        },
      },
    },
    include: { guardians: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } },
  });

  return family;
}
