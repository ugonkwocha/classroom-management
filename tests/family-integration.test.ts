import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi, beforeEach, afterAll } from 'vitest';
import prisma from '@/lib/prisma';
import { DELETE as removeEmpty } from '@/app/api/families/route';
import { ensurePaidFamily } from '@/lib/paid-registration-utils';
import { PUT as edit, DELETE as remove } from '@/app/api/families/[id]/route';
import { POST as merge } from '@/app/api/families/[id]/merge/route';
import { PUT as move } from '@/app/api/students/[id]/family/route';
import { requireParentGuardian } from '@/lib/access-control';
import { getParentDashboard } from '@/lib/parent-dashboard';
import { resolveCertificateRecipients } from '@/lib/certificate-service';

const state = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('@/lib/auth', () => ({ getActiveSessionUser: async () => ({ userId: 'reviewer', role: state.role }) }));

const enabled = process.env.FAMILY_INTEGRATION_TESTS === '1';
function request(payload: unknown) {
  return new NextRequest('http://localhost/test', { method: 'PUT', body: JSON.stringify(payload) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe.skipIf(!enabled)('disposable household database', () => {
  let a: string, b: string, closed: string, student: string;
  let parentId: string, first: string, second: string, email: string;
  const snapshot = () => prisma.parentGuardian.findMany({ where: { familyId: a }, orderBy: { id: 'asc' } });
  beforeEach(async () => {
    state.role = 'ADMIN';
    const seed = randomUUID();
    a = seed + 'a'; b = seed + 'b'; closed = seed + 'c'; student = seed + 's';
    parentId = seed + 'p'; first = seed + 'g1'; second = seed + 'g2'; email = seed + '@example.invalid';
    const contact = { firstName: 'Demo', lastName: 'Guardian', email, emailNormalized: email };
    const url = new URL(process.env.DATABASE_URL || '');
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/academy_family_test') {
      throw new Error('Use the isolated local academy_family_test database');
    }
    await prisma.user.create({ data: { id: parentId, firstName: 'Demo', lastName: 'Parent', role: 'PARENT', email, password: 'disabled' } });
    await prisma.family.create({ data: { id: a, displayName: 'First', guardians: { create: [
      { ...contact, id: first, isPrimary: true, userId: parentId },
      { ...contact, email: 'second@example.invalid', emailNormalized: 'second@example.invalid', id: second, needsReview: true },
    ] }, students: { create: { id: student, firstName: 'One', lastName: 'Child', parentEmail: email } } } });
    await prisma.family.create({ data: { id: b, displayName: 'Second', guardians: { create: {
      ...contact, email: 'other@example.invalid', emailNormalized: 'other@example.invalid', isPrimary: true,
    } } } });
    await prisma.family.create({ data: { id: closed, displayName: 'Closed', isArchived: true } });
  });
  afterAll(async () => { await prisma.$disconnect(); });

  it('never replaces omitted guardians and rejects unsafe changes atomically', async () => {
    const before = await snapshot();
    expect((await edit(request({ displayName: 'Renamed' }), params(a))).status).toBe(200);
    expect(await snapshot()).toEqual(before);
    for (const guardians of [[], [{ firstName: 'Old client' }], [{ id: first, userId: null }], [{ id: second, needsReview: false }],
      [{ id: first, firstName: 'Rollback' }, { id: 'unrelated' }]]) {
      expect((await edit(request({ displayName: 'Unwanted', guardians }), params(a))).status).toBeGreaterThanOrEqual(400);
    }
    expect((await prisma.family.findUniqueOrThrow({ where: { id: a } })).displayName).toBe('Renamed');
    expect(await snapshot()).toEqual(before);
    expect((await edit(request({ guardians: [{ id: first, firstName: 'Updated' }] }), params(a))).status).toBe(200);
    const after = await snapshot();
    expect(after[0]).toMatchObject({ firstName: 'Updated', userId: parentId, isPrimary: true });
    expect(after[1]).toEqual(before[1]);
  });

  it('checks authority and contact review before restoring access or changing the primary', async () => {
    expect((await edit(request({ primaryGuardianId: second }), params(a))).status).toBe(409);
    expect((await edit(request({ guardians: [{ id: first, phone: '1234567890' }] }), params(a))).status).toBe(200);
    const [pending] = await snapshot();
    expect(pending).toMatchObject({ needsReview: true, userId: parentId });
    await expect(requireParentGuardian(parentId, a)).rejects.toThrow();
    await expect(getParentDashboard(parentId)).rejects.toThrow('Linked family access was not found');
    expect(resolveCertificateRecipients({ email: null, parentEmail: email, family: { guardians: [pending] } })).toEqual([]);
    const verify = { verifiedGuardian: { id: first, updatedAt: pending.updatedAt } };
    state.role = 'STAFF';
    expect((await edit(request(verify), params(a))).status).toBe(403);
    state.role = 'ADMIN';
    expect((await edit(request(verify), params(a))).status).toBe(200);
    await expect(requireParentGuardian(parentId, a)).resolves.toMatchObject({ id: first });
    const [, alternate] = await snapshot();
    expect((await edit(request({ verifiedGuardian: { id: second, updatedAt: alternate.updatedAt } }), params(a))).status).toBe(200);
    expect((await edit(request({ primaryGuardianId: second }), params(a))).status).toBe(200);
    expect((await snapshot()).filter(g => g.isPrimary).map(g => g.id)).toEqual([second]);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: student } })).parentEmail).toBe(alternate.email);
  });

  it('never links an incoming registration by contact alone or grants access to a mismatched account', async () => {
    const profile = { firstName: 'Demo', lastName: 'Parent', email };
    await expect(prisma.$transaction(tx => ensurePaidFamily(tx, profile))).rejects.toThrow('Review the match');
    await expect(prisma.$transaction(tx => ensurePaidFamily(tx, profile, closed))).rejects.toThrow('active family');
    await expect(prisma.$transaction(tx => ensurePaidFamily(tx, profile, a))).resolves.toMatchObject({ id: a });
    expect((await edit(request({ guardians: [{ id: first, email: 'changed@example.invalid' }] }), params(a))).status).toBe(200);
    const [changed] = await snapshot();
    const verifiedGuardian = { id: first, updatedAt: changed.updatedAt };
    expect((await edit(request({ verifiedGuardian }), params(a))).status).toBe(409);
    expect(changed).toMatchObject({ needsReview: true, userId: parentId });
    await expect(requireParentGuardian(parentId, a)).rejects.toThrow();
  });

  it('protects links on empty households, even in a filtered bulk delete', async () => {
    const empty = await prisma.family.create({ data: { displayName: 'Deletable' } });
    const other = await prisma.family.create({ data: { displayName: 'Other' } });
    expect((await move(request({ fromFamilyId: a, familyId: b }), params(student))).status).toBe(200);
    expect((await remove(request({}), params(a))).status).toBe(409);
    const response = await removeEmpty(request({ familyIds: [a, b, closed, empty.id] }));
    expect(await response.json()).toMatchObject({ deletedFamilies: 1 });
    expect(await prisma.family.count({ where: { id: { in: [a, b, closed, other.id] } } })).toBe(4);
  });

  it('checks source and destination on moves and leaves merged contacts pending', async () => {
    const transfer = (fromFamilyId: string, familyId: string) => move(request({ fromFamilyId, familyId }), params(student));
    expect((await transfer(a, closed)).status).toBe(409);
    expect((await transfer(a, b)).status).toBe(200);
    expect((await transfer(a, b)).status).toBe(409);
    expect((await transfer(b, a)).status).toBe(200);
    const result = await merge(request({ sourceFamilyId: a }), params(b));
    expect(result.status).toBe(200);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: student } })).familyId).toBe(b);
    expect((await prisma.family.findUniqueOrThrow({ where: { id: a } })).isArchived).toBe(true);
    expect(await prisma.parentGuardian.findFirst({ where: { familyId: b, email } })).toMatchObject({ needsReview: true, userId: null });
    await expect(requireParentGuardian(parentId, a)).rejects.toThrow();
    await expect(requireParentGuardian(parentId, b)).rejects.toThrow();
    expect((await edit(request({ displayName: 'Changed' }), params(a))).status).toBe(409);
  });
});
