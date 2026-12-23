import type { ParentGuardian, Prisma } from '@prisma/client';
import { GuardianRelationship } from '@prisma/client';
import { familyInclude, normalizeGuardianInput, primaryGuardianLegacyData } from './family-server';
import { normalizeEmail } from './family-utils';

export class FamilyEditError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new FamilyEditError('Expected an object');
  return input as Record<string, unknown>;
}

const editable = ['firstName', 'lastName', 'relationship', 'email', 'phone', 'phoneCountryCode'] as const;

export function guardianChanges(current: ParentGuardian, input: unknown) {
  const patch = record(input);
  if (patch.id !== current.id) throw new FamilyEditError('Select a guardian in this family', 409);
  if (patch.updatedAt !== undefined && patch.updatedAt !== current.updatedAt.toISOString()) {
    throw new FamilyEditError('This guardian has changed. Reload the family before saving.', 409);
  }
  for (const key of Object.keys(patch)) {
    if (!['id', 'updatedAt', ...editable].includes(key)) throw new FamilyEditError('Only guardian profile fields can be edited here');
  }
  const fields: Record<string, string | null> = {};
  for (const key of editable) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value !== null && typeof value !== 'string') throw new FamilyEditError('Invalid guardian details');
    fields[key] = typeof value === 'string' ? value.trim() : null;
  }
  const next = { ...current, ...fields };
  if (!next.firstName || !next.lastName || !Object.values(GuardianRelationship).includes(next.relationship)) {
    throw new FamilyEditError('Enter the guardian’s name and relationship');
  }
  const data = normalizeGuardianInput(next);
  if (data.email && !/^[^\s@]+@[^\s@]+$/.test(data.email)) throw new FamilyEditError('Enter a valid email');
  if (data.phone && !data.phoneNormalized) throw new FamilyEditError('Enter a valid phone number');
  const previous = normalizeGuardianInput(current);
  const contactChanged = data.emailNormalized !== previous.emailNormalized ||
    data.phoneNormalized !== previous.phoneNormalized || data.phoneCountryCode !== previous.phoneCountryCode;
  if (contactChanged && !data.email && !data.phone) throw new FamilyEditError('Keep an email address or phone number');
  return { ...data, needsReview: current.needsReview || contactChanged };
}

// Only mutate the selected row. Concurrent moves, edits and reviews must not overwrite each other.
export async function editGuardian(tx: Prisma.TransactionClient, current: ParentGuardian, input: unknown) {
  const data = guardianChanges(current, input);
  const result = await tx.parentGuardian.updateMany({
    where: { id: current.id, familyId: current.familyId, updatedAt: current.updatedAt },
    data,
  });
  if (result.count !== 1) throw new FamilyEditError('Guardian changed. Reload the family.', 409);
  if (current.isPrimary && current.isActive) {
    await tx.student.updateMany({
      where: { familyId: current.familyId },
      data: primaryGuardianLegacyData(data),
    });
  }
  return { ...current, ...data };
}

export async function editFamily(tx: Prisma.TransactionClient, id: string, input: unknown, canReview: boolean) {
  const body = record(input);
  const allowed = ['displayName', 'guardians', 'primaryGuardianId', 'verifiedGuardian', 'isArchived'];
  if (!Object.keys(body).length || Object.keys(body).some(key => !allowed.includes(key))) {
    throw new FamilyEditError('Unrecognized family change');
  }
  const control = ['primaryGuardianId', 'verifiedGuardian', 'isArchived'].some(key => key in body);
  if (control && Object.keys(body).length !== 1) throw new FamilyEditError('Save this decision separately');
  if (control && !canReview) throw new FamilyEditError('Administrator approval required', 403);

  await tx.$queryRaw`SELECT id FROM "Family" WHERE id = ${id} FOR UPDATE`;
  const family = await tx.family.findUnique({ where: { id }, include: { guardians: { include: { user: { select: { email: true, isActive: true } } } } } });
  if (!family) throw new FamilyEditError('Family not found', 404);
  if (family.isArchived && body.isArchived !== false) throw new FamilyEditError('This family is archived', 409);
  const find = (guardianId: unknown) => {
    const current = family.guardians.find(item => item.id === guardianId);
    if (!current) throw new FamilyEditError('Select an existing guardian in this family', 409);
    return current;
  };
  if ('isArchived' in body) {
    if (typeof body.isArchived !== 'boolean') throw new FamilyEditError('Invalid archive status');
    await tx.family.update({ where: { id }, data: { isArchived: body.isArchived } });
  }
  if ('displayName' in body) {
    if (typeof body.displayName !== 'string' || !body.displayName.trim()) throw new FamilyEditError('Enter a family name');
    await tx.family.update({ where: { id }, data: { displayName: body.displayName.trim() } });
  }
  if ('guardians' in body) {
    if (!Array.isArray(body.guardians) || !body.guardians.length) throw new FamilyEditError('Select a guardian to edit');
    const seen = new Set<string>();
    for (const patch of body.guardians) {
      const current = find(record(patch).id);
      if (seen.has(current.id)) throw new FamilyEditError('Duplicate guardian');
      seen.add(current.id);
      await editGuardian(tx, current, patch);
    }
  }
  if ('verifiedGuardian' in body) {
    const reviewed = record(body.verifiedGuardian);
    const current = find(reviewed.id);
    if (!current.isActive || !current.needsReview || reviewed.updatedAt !== current.updatedAt.toISOString()) {
      throw new FamilyEditError('Reload and check the current guardian details', 409);
    }
    if (current.user && (!current.user.isActive || normalizeEmail(current.user.email) !== normalizeEmail(current.email))) {
      throw new FamilyEditError('The linked account does not match. Resolve the account link before approval.', 409);
    }
    const updated = await tx.parentGuardian.update({
      where: { id: current.id, familyId: id, updatedAt: current.updatedAt },
      data: { needsReview: false },
    });
    if (updated.isPrimary) await tx.student.updateMany({ where: { familyId: id }, data: primaryGuardianLegacyData(updated) });
  }
  if ('primaryGuardianId' in body) {
    const primary = find(body.primaryGuardianId);
    if (!primary.isActive || primary.needsReview) throw new FamilyEditError('Choose an active, reviewed guardian', 409);
    await tx.parentGuardian.updateMany({ where: { familyId: id, isPrimary: true }, data: { isPrimary: false } });
    await tx.parentGuardian.update({ where: { id: primary.id, familyId: id }, data: { isPrimary: true } });
    await tx.student.updateMany({ where: { familyId: id }, data: primaryGuardianLegacyData(primary) });
  }
  return tx.family.findUniqueOrThrow({ where: { id }, include: familyInclude });
}
