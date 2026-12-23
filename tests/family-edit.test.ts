import { describe, expect, it } from 'vitest';
import type { ParentGuardian } from '@prisma/client';
import { importFamilyMatches } from '@/lib/guardian-phone';
import { guardianChanges } from '@/lib/family-edit';
import { guardianForSave, primaryGuardianLegacyData } from '@/lib/family-server';
import { previewFamilies } from '@/scripts/backfill-families';

const guardian: ParentGuardian = {
  id: 'g', familyId: 'a', userId: 'u', firstName: 'Mia', lastName: 'Demo', email: 'mia@example.invalid',
  emailNormalized: 'mia@example.invalid', phone: '08000000000', phoneNormalized: '08000000000', phoneCountryCode: 'NG',
  isActive: true, isPrimary: true, needsReview: false, relationship: 'PARENT',
  updatedAt: new Date(1000), createdAt: new Date(0),
};

describe('required guardian phone', () => {
  it.each([undefined, null, '', '  ', '---', '123', '0800x0000000', '08000000000abc', '+9999999999999999'])(
    'rejects %j even with a guardian email', phone => {
      expect(() => guardianForSave({ ...guardian, phone })).toThrow(/phone/i);
      if (phone !== undefined) expect(() => guardianChanges(guardian, { id: 'g', phone })).toThrow(/phone/i);
    }
  );
  it.each([
    ['0800 000 0000', 'NG'], ['+234 800 000 0000', 'NG'], ['2348000000000', 'NG'],
    ['+1 (416) 555-0100', 'CA'], ['+44 20 7946 0000', 'GB'],
  ])('accepts %s in %s without requiring an email', (phone, phoneCountryCode) => {
    expect(guardianForSave({ ...guardian, email: null, phone, phoneCountryCode }).phone).toBe(phone);
  });
  it('adds potential matches for a corrected import phone without duplicating or auto-linking families', () => {
    const a = { id: 'a', guardians: [guardian], isArchived: false };
    const b = { ...a, id: 'b' };
    const archived = { ...a, id: 'c', isArchived: true };
    const original = [a];
    expect(importFamilyMatches(original, [a, b, archived], '+234 800 000 0000', 'NG')).toEqual([a, b]);
    expect(importFamilyMatches(original, [a, b], '', 'NG')).toEqual([a]);
    expect(original).toEqual([a]);
  });

  it('reports missing numbers without changing historical records', () => {
    const legacy = { ...guardian, phone: null, phoneNormalized: null };
    expect(previewFamilies([], [legacy], []).issues).toContainEqual({
      type: 'missing_guardian_phone', familyId: 'a', guardianId: 'g',
    });
    expect(guardianChanges(legacy, { id: 'g', phone: guardian.phone }).needsReview).toBe(true);
    expect(legacy.phone).toBeNull();
  });
});

describe('guardian patch', () => {
  it('retains omitted fields and does not clear a review or reactivate an account', () => {
    const data = guardianChanges({ ...guardian, needsReview: true, isActive: false }, { id: 'g', lastName: 'New' });
    expect(data).toMatchObject({ firstName: 'Mia', lastName: 'New', isPrimary: true, isActive: false, needsReview: true });
    expect(data).not.toHaveProperty('userId');
    expect(primaryGuardianLegacyData(data).parentEmail).toBeNull();
  });

  it('flags changed contact ownership but ignores formatting differences', () => {
    expect(guardianChanges(guardian, { id: 'g', phone: '0800-000-0000', email: ' Mia@EXAMPLE.invalid ' }).needsReview).toBe(false);
    expect(guardianChanges(guardian, { id: 'g', email: 'new@example.invalid' }).needsReview).toBe(true);
    expect(guardianChanges(guardian, { id: 'g', phone: '4165550100', phoneCountryCode: 'CA' }).needsReview).toBe(true);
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
