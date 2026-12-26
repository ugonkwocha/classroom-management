import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi, beforeEach, afterAll } from 'vitest';
import prisma from '@/lib/prisma';
import { ensureFamilyForStudentInput } from '@/lib/family-server';
import { GET as search, POST as create, DELETE as removeEmpty } from '@/app/api/families/route';
import { ensurePaidFamily, findMatchingFamilies } from '@/lib/paid-registration-utils';
import { PUT as edit, DELETE as remove } from '@/app/api/families/[id]/route';
import { POST as merge } from '@/app/api/families/[id]/merge/route';
import { PUT as move } from '@/app/api/students/[id]/family/route';
import { PUT as updateStudent } from '@/app/api/students/[id]/route';
import { POST as admission, GET as familyCase } from '@/app/api/portal/admissions/route';
import { requireParentGuardian } from '@/lib/access-control';
import { PUT as saveWhatsApp } from '@/app/api/portal/parent/whatsapp/route';
import { getParentDashboard } from '@/lib/parent-dashboard';
import { resolveCertificateRecipients } from '@/lib/certificate-service';

const state = vi.hoisted(() => ({ role: 'ADMIN', userId: 'reviewer' }));
vi.mock('@/lib/auth', () => ({ getActiveSessionUser: async () => ({ userId: state.userId, role: state.role }) }));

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
    state.userId = 'reviewer';
    const seed = randomUUID();
    a = seed + 'a'; b = seed + 'b'; closed = seed + 'c'; student = seed + 's';
    parentId = seed + 'p'; first = seed + 'g1'; second = seed + 'g2'; email = seed + '@example.invalid';
    const contact = { firstName: 'Demo', lastName: 'Guardian', email, emailNormalized: email, phone: '08000000000', phoneNormalized: '08000000000', phoneCountryCode: 'NG' };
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

  it('accepts an optional birthday for a new learner and preserves it on unrelated updates', async () => {
    state.role = 'CUSTOMER_SUPPORT';
    const learner = { action: 'learner', familyId: a, firstName: 'Leap', lastName: 'Child' };
    const add = (body: object) => admission(new NextRequest('http://localhost/test', { method: 'POST', body: JSON.stringify(body) }));
    expect((await add({ ...learner, dateOfBirth: '2015-02-29' })).status).toBe(400);
    expect((await add({ ...learner, dateOfBirth: '2016-02-29' })).status).toBe(200);
    expect((await add({ ...learner, firstName: 'Sibling' })).status).toBe(200);
    const saved = await prisma.student.findFirstOrThrow({ where: { familyId: a, firstName: 'Leap' } });
    expect(saved.dateOfBirth).toEqual(new Date('2016-02-29'));
    const household = await familyCase(new NextRequest('http://localhost/test?family=' + a));
    expect(household.status).toBe(200);
    expect(await household.text()).not.toContain('dateOfBirth');
    state.role = 'ADMIN';
    const result = await updateStudent(request({ paymentStatus: 'CONFIRMED' }), params(saved.id));
    expect(result.status).toBe(200);
    expect((await result.json()).dateOfBirth).toBe('2016-02-29T00:00:00.000Z');
    const clear = await updateStudent(request({ dateOfBirth: '' }), params(saved.id));
    expect((await clear.json()).dateOfBirth).toBeNull();
  });

  it('requires a phone on every guardian and rejects invalid changes without writing', async () => {
    const profile = { firstName: 'Demo', lastName: 'Guardian', email };
    const valid = { ...profile, email: null, phone: '+234 800 000 0002' };
    const count = await prisma.family.count();
    for (const guardians of [[profile], [valid, profile], [{ ...profile, phone: '123' }]]) {
      const response = await create(request({ guardians }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/phone/i);
    }
    await expect(ensureFamilyForStudentInput({ parentFirstName: 'Demo', parentLastName: 'Parent', parentEmail: email })).rejects.toThrow(/phone/i);
    await expect(prisma.$transaction(tx => ensurePaidFamily(tx, profile))).rejects.toThrow(/phone/i);
    expect(await prisma.family.count()).toBe(count);
    const before = await snapshot();
    expect((await edit(request({ guardians: [{ id: first, phone: ' ' }] }), params(a))).status).toBe(400);
    expect(await snapshot()).toEqual(before);
    expect((await create(request({ guardians: [valid] }))).status).toBe(201);
  });

  const linked = { sameAsPhone: true, number: '', countryCode: 'NG', consentFor: '+2348000000000' };
  const alternate = { sameAsPhone: false, number: '4165550100', countryCode: 'CA', consentFor: null };
  const preference = (guardianId: string) => prisma.guardianWhatsAppPreference.findUniqueOrThrow({ where: { guardianId } });

  it('captures optional WhatsApp details on creation and keeps the primary phone for student contact', async () => {
    const profile = { firstName: 'Demo', lastName: 'Other', phone: '08000000000' };
    const response = await create(request({ guardians: [{ ...profile, whatsapp: alternate }] }));
    expect(response.status).toBe(201);
    const [guardian] = (await response.json()).guardians;
    expect(guardian).toMatchObject({ phone: profile.phone, whatsapp: { number: '+14165550100', consentedAt: null } });
    expect(await preference(guardian.id)).toMatchObject({ source: 'STAFF', recordedById: 'reviewer' });
    expect((await create(request({ guardians: [{ ...profile, whatsapp: { ...alternate, number: '12' } }] }))).status).toBe(400);
    const created = await prisma.$transaction(tx => ensurePaidFamily(tx, { ...profile, whatsapp: linked }, null,
      { forceCreate: true, recordedById: 'reviewer' }));
    expect(await preference(created.guardians[0].id)).toMatchObject({ number: linked.consentFor, consentedAt: expect.any(Date) });
  });

  it('isolates WhatsApp changes from contact review and clears linked consent on a primary number change', async () => {
    const [before, other] = await snapshot();
    const patch = { guardians: [{ id: first, updatedAt: before.updatedAt, whatsapp: linked }] };
    expect((await edit(request(patch), params(a))).status).toBe(200);
    expect((await edit(request(patch), params(a))).status).toBe(409);
    const [after, unchanged] = await snapshot();
    expect({ ...after, updatedAt: before.updatedAt }).toEqual(before);
    expect(unchanged).toEqual(other);
    expect(await preference(first)).toMatchObject({ number: linked.consentFor, consentedAt: expect.any(Date) });
    expect((await edit(request({ guardians: [{ id: first, phone: '8000000000' }] }), params(a))).status).toBe(200);
    expect((await preference(first)).consentedAt).toBeInstanceOf(Date);
    expect((await edit(request({ guardians: [{ id: first, phone: '08000000008' }] }), params(a))).status).toBe(200);
    expect(await preference(first)).toMatchObject({ number: '+2348000000008', consentedAt: null });
    expect((await snapshot())[0]).toMatchObject({ userId: parentId, needsReview: true });
    state.userId = parentId;
    state.role = 'PARENT';
    const payload = { guardianId: first, updatedAt: (await snapshot())[0].updatedAt, whatsapp: alternate };
    expect((await saveWhatsApp(request(payload))).status).toBe(404);
  });

  it('only presents and updates the signed-in parent’s preferences and supports withdrawal', async () => {
    const [own, other] = await snapshot();
    expect((await edit(request({ guardians: [{ id: second, updatedAt: other.updatedAt, whatsapp: alternate }] }), params(a))).status).toBe(200);
    const dashboard = await getParentDashboard(parentId);
    expect(dashboard.notificationContacts.map(item => item.id)).toEqual([first]);
    expect(JSON.stringify(dashboard)).not.toContain('+14165550100');
    const payload = { guardianId: first, updatedAt: own.updatedAt, whatsapp: linked };
    expect((await saveWhatsApp(request(payload))).status).toBe(403);
    state.userId = parentId;
    state.role = 'PARENT';
    expect((await saveWhatsApp(request({ ...payload, guardianId: second }))).status).toBe(404);
    expect((await saveWhatsApp(request({ ...payload, phone: '08000000001' }))).status).toBe(400);
    const response = await saveWhatsApp(request(payload));
    expect(response.status).toBe(200);
    const saved = await response.json();
    expect(saved.whatsapp.consentedAt).toBeTruthy();
    expect(await preference(first)).toMatchObject({ recordedById: parentId, source: 'PARENT' });
    expect((await saveWhatsApp(request({ ...payload, whatsapp: alternate }))).status).toBe(409);
    const withdraw = { ...payload, updatedAt: saved.updatedAt, whatsapp: { ...linked, consentFor: null } };
    expect((await saveWhatsApp(request(withdraw))).status).toBe(200);
    expect(await preference(first)).toMatchObject({ consentedAt: null, number: linked.consentFor });
    expect((await snapshot())[0]).toMatchObject({ userId: parentId, phone: own.phone, needsReview: false });
  });

  it('finds legacy and newly saved phone formats without pausing access for a formatting edit', async () => {
    const match = async (phone: string) => (await findMatchingFamilies({ phone, phoneCountryCode: 'NG' })).map(f => f.id);
    expect(await match('8000000000')).toContain(a);
    expect(await match('+234 800 000 0000')).toContain(a);
    const submitted = { firstName: 'Demo', lastName: 'Parent', phone: '8000000000' };
    await expect(prisma.$transaction(tx => ensurePaidFamily(tx, submitted))).rejects.toThrow('Review the match');
    expect((await edit(request({ guardians: [{ id: first, phone: submitted.phone }] }), params(a))).status).toBe(200);
    expect((await snapshot())[0]).toMatchObject({ phoneNormalized: '2348000000000', needsReview: false, userId: parentId });
    expect(await match('08000000000')).toContain(a);
    const response = await search(new NextRequest('http://localhost/api/families?search=08000000000'));
    expect(response.status).toBe(200);
    expect(await response.json()).toContainEqual(expect.objectContaining({ id: a }));
    expect((await edit(request({ guardians: [{ id: first, phone: '+234 800 000 0000' }] }), params(a))).status).toBe(200);
    expect((await snapshot())[0].needsReview).toBe(false);
  });

  it('allows a historical contact to be repaired before verification', async () => {
    const legacy = await prisma.parentGuardian.update({
      where: { id: first }, data: { phone: null, phoneNormalized: null, needsReview: true },
    });
    const verify = { verifiedGuardian: { id: first, updatedAt: legacy.updatedAt } };
    expect((await edit(request(verify), params(a))).status).toBe(400);
    expect((await edit(request({ displayName: 'Still readable' }), params(a))).status).toBe(200);
    await expect(prisma.$transaction(tx => ensurePaidFamily(tx, legacy, a))).rejects.toThrow(/phone/i);
    expect((await edit(request({ guardians: [{ id: first, phone: '08000000002' }] }), params(a))).status).toBe(200);
    expect((await snapshot())[0]).toMatchObject({ phone: '08000000002', userId: parentId, needsReview: true });
  });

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
    expect((await edit(request({ guardians: [{ id: first, phone: '08000000001' }] }), params(a))).status).toBe(200);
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
    const profile = { firstName: 'Demo', lastName: 'Parent', email, phone: '08000000000' };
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
