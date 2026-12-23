import type { ParentGuardian, Prisma } from '@prisma/client';
import { GuardianRelationship } from '@prisma/client';
import { familyInclude, guardianForSave, normalizeGuardianInput, primaryGuardianLegacyData } from './family-server';
import { requireGuardianPhone } from './guardian-phone';
import { whatsappChange } from './whatsapp';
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
    if (!['id', 'updatedAt', 'whatsapp', ...editable].includes(key)) throw new FamilyEditError('Only guardian profile fields can be edited here');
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
  const data = guardianForSave(next);
  if (data.email && !/^[^\s@]+@[^\s@]+$/.test(data.email)) throw new FamilyEditError('Enter a valid email');
  const previous = normalizeGuardianInput(current);
  const contactChanged = data.emailNormalized !== previous.emailNormalized ||
    data.phoneNormalized !== previous.phoneNormalized || data.phoneCountryCode !== previous.phoneCountryCode;
  return { ...data, needsReview: current.needsReview || contactChanged };
}

// Only mutate the selected row. Concurrent moves, edits and reviews must not overwrite each other.
export async function editGuardian(tx: Prisma.TransactionClient, current: ParentGuardian, input: unknown, recordedById: string) {
  const patch = record(input);
  if ('whatsapp' in patch && !patch.updatedAt) throw new FamilyEditError('Reload the guardian before updating WhatsApp.', 409);
  const data = guardianChanges(current, input);
  const profileEdited = editable.some(key => key in patch);
  const saved = 'whatsapp' in patch || 'phone' in patch || 'phoneCountryCode' in patch
    ? await tx.guardianWhatsAppPreference.findUnique({ where: { guardianId: current.id } })
    : null;
  const preference = whatsappChange(patch.whatsapp, data, saved, recordedById, 'STAFF');
  if (!profileEdited && !preference) return current;
  const result = await tx.parentGuardian.updateMany({
    where: { id: current.id, familyId: current.familyId, updatedAt: current.updatedAt },
    data: profileEdited ? data : { updatedAt: new Date() },
  });
  if (result.count !== 1) throw new FamilyEditError('Guardian changed. Reload the family.', 409);
  if (preference) {
    await tx.guardianWhatsAppPreference.upsert({
      where: { guardianId: current.id },
      create: { guardianId: current.id, ...preference },
      update: preference,
    });
  }
  if (current.isPrimary && current.isActive && profileEdited) {
    await tx.student.updateMany({
      where: { familyId: current.familyId },
      data: primaryGuardianLegacyData(data),
    });
  }
  return profileEdited ? { ...current, ...data } : current;
}

export async function editFamily(tx: Prisma.TransactionClient, id: string, input: unknown, canReview: boolean, recordedById: string) {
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
      await editGuardian(tx, current, patch, recordedById);
    }
  }
  if ('verifiedGuardian' in body) {
    const reviewed = record(body.verifiedGuardian);
    const current = find(reviewed.id);
    if (!current.isActive || !current.needsReview || reviewed.updatedAt !== current.updatedAt.toISOString()) {
      throw new FamilyEditError('Reload and check the current guardian details', 409);
    }
    requireGuardianPhone(current);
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
    requireGuardianPhone(primary);
    await tx.parentGuardian.updateMany({ where: { familyId: id, isPrimary: true }, data: { isPrimary: false } });
    await tx.parentGuardian.update({ where: { id: primary.id, familyId: id }, data: { isPrimary: true } });
    await tx.student.updateMany({ where: { familyId: id }, data: primaryGuardianLegacyData(primary) });
  }
  return tx.family.findUniqueOrThrow({ where: { id }, include: familyInclude });
}
