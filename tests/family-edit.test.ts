import { describe, expect, it } from 'vitest';
import type { ParentGuardian } from '@prisma/client';
import { guardianChanges } from '@/lib/family-edit';
import { primaryGuardianLegacyData } from '@/lib/family-server';
import { previewFamilies } from '@/scripts/backfill-families';

const guardian: ParentGuardian = {
  id: 'g', familyId: 'a', userId: 'u', firstName: 'Mia', lastName: 'Demo', email: 'mia@example.invalid',
  emailNormalized: 'mia@example.invalid', phone: '123', phoneNormalized: '123', phoneCountryCode: 'NG',
  isActive: true, isPrimary: true, needsReview: false, relationship: 'PARENT',
  updatedAt: new Date(1000), createdAt: new Date(0),
};

describe('guardian patch', () => {
  it('retains omitted fields and does not clear a review or reactivate an account', () => {
    const data = guardianChanges({ ...guardian, needsReview: true, isActive: false }, { id: 'g', lastName: 'New' });
    expect(data).toMatchObject({ firstName: 'Mia', lastName: 'New', isPrimary: true, isActive: false, needsReview: true });
    expect(data).not.toHaveProperty('userId');
    expect(primaryGuardianLegacyData(data).parentEmail).toBeNull();
  });

  it('flags changed contact ownership but ignores formatting differences', () => {
    expect(guardianChanges(guardian, { id: 'g', phone: '1-23', email: ' Mia@EXAMPLE.invalid ' }).needsReview).toBe(false);
    expect(guardianChanges(guardian, { id: 'g', email: 'new@example.invalid' }).needsReview).toBe(true);
    expect(guardianChanges(guardian, { id: 'g', phoneCountryCode: 'CA' }).needsReview).toBe(true);
  });

  it.each([{ id: 'other' }, { id: 'g', updatedAt: 'old' }, { id: 'g', userId: 'other' },
    { id: 'g', isPrimary: true }, { id: 'g', isActive: true }, { id: 'g', needsReview: false },
    { id: 'g', email: 4 }, { id: 'g', firstName: ' ' }, { id: 'g', relationship: null }])('rejects %j', patch => {
    expect(() => guardianChanges(guardian, patch)).toThrow();
  });
});

it('reports both links in a contact chain without publishing names, email or phone', () => {
  const report = previewFamilies([
    { id: 'x', familyId: 'a', parentEmail: 'shared@example.invalid' },
    { id: 'y', familyId: 'b', parentEmail: 'SHARED@example.invalid', parentPhone: '555-1212' },
    { id: 'z', familyId: 'c', parentPhone: '5551212' },
    { id: 'orphan', familyId: null },
  ], [guardian], [{ id: 'r', studentId: 'x', familyId: 'b' }]);
  expect(report.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'shared_email', familyIds: ['a', 'b'] }),
    expect.objectContaining({ type: 'shared_phone', familyIds: ['b', 'c'] }),
    expect.objectContaining({ type: 'missing_family' }), expect.objectContaining({ type: 'receipt_owner_check' }),
  ]));
  expect(JSON.stringify(report)).not.toMatch(/example.invalid|555|Mia/);
});
