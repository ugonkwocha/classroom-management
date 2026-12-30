import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import prisma from '@/lib/prisma';
import { GET as deskGet, POST as deskPost } from '@/app/api/portal/admissions/registrations/route';
import { GET as parentGet, POST as parentPost } from '@/app/api/registration/route';
import { GET as dashboard } from '@/app/api/portal/parent/dashboard/route';
import { recordPurchase } from '@/lib/admission-purchase';
import { REGISTRATION_COOKIE } from '@/lib/registration-access';

const mock = vi.hoisted(() => ({ userId: 'officer', role: 'CUSTOMER_SUPPORT', delivery: true, token: '' }));
vi.mock('@/lib/auth', () => ({ getActiveSessionUser: async () => mock.userId && ({ userId: mock.userId, role: mock.role }) }));
vi.mock('@/lib/email', () => ({
  sendRegistrationAccessEmail: async (_email: string, href: string) => {
    mock.token = new URL(href).hash.slice(1);
    return { success: mock.delivery };
  },
}));

const request = (id = '', body?: object, cookie = '') => new NextRequest('http://localhost/test?id=' + id, {
  method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie },
  body: body && JSON.stringify(body),
});
const staff = (body: object) => deskPost(request('', body));
const parent = (body: object, cookie = '') => parentPost(request('', body, cookie));
const show = (id: string, cookie = '') => parentGet(request(id, undefined, cookie));
const send = (id: string) => staff({ action: 'send', id, confirmed: true });
const verify = (id: string) => parent({ action: 'verify', id, token: mock.token });
const signIn = async (id: string) => {
  expect((await send(id)).status).toBe(200);
  const response = await verify(id);
  expect(response.status).toBe(200);
  const cookie = response.cookies.get(REGISTRATION_COOKIE);
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.path).toBe('/api/registration');
  return REGISTRATION_COOKIE + '=' + cookie!.value;
};
const price = { priceType: 'REG_TEST', amount: 56000 };
const create = async (data: object): Promise<string> => {
  const res = await staff(data);
  expect(res.status).toBe(200);
  return (await res.json()).id;
};
const counts = () => Promise.all([prisma.user.count(), prisma.student.count(), prisma.family.count(),
  prisma.programEnrollment.count(), prisma.enrollmentPaymentRecord.count(), prisma.admissionPayment.count(), prisma.emailLog.count()]);
const family = async (email: string) => {
  const user = await prisma.user.create({ data: {
    email, firstName: 'Demo', lastName: 'Parent', role: 'PARENT', password: 'disabled',
  } });
  const row = await prisma.family.create({ data: { displayName: 'Demo family', guardians: { create: {
    firstName: 'Demo', lastName: 'Parent', isPrimary: true, userId: user.id, email, emailNormalized: email,
    phone: '08012345678', phoneCountryCode: 'NG',
  } }, students: { create: { firstName: 'One', lastName: 'Child', dateOfBirth: new Date('2016-02-29') } } },
  include: { guardians: true, students: true } });
  return { userId: user.id, familyId: row.id, guardianId: row.guardians[0].id, studentId: row.students[0].id };
};

describe.skipIf(process.env.FAMILY_INTEGRATION_TESTS !== '1')('registration access on a disposable database', () => {
  let programId: string, courseId: string, first: string, alternate: string, second: string;
  const input = () => ({
    action: 'create', requestId: randomUUID(), approved: true, email: randomUUID() + '@example.invalid',
    name: 'Demo Parent', phone: '8012345678', country: 'NG',
    learners: [
      { firstName: 'One', lastName: 'Child', dob: '2016-02-29', selections: [
        { ...price, offerId: first, alternatives: [alternate] }, { ...price, offerId: second, reported: true },
      ] },
      { firstName: 'Two', lastName: 'Child', selections: [{ ...price, offerId: first, alternatives: [alternate] }] },
    ],
  });
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL || '');
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/academy_family_test') throw Error('Disposable recovery database required.');
    vi.stubEnv('COOLIFY_BRANCH', 'develop');
    vi.stubEnv('ADMISSIONS_REVIEW', '');
    const season = (await prisma.seasonOption.findFirstOrThrow()).code;
    programId = (await prisma.program.create({ data: { type: 'HOLIDAY_CAMP', batches: 2, name: 'Registration term',
      year: 2035, slots: ['Morning', 'Evening'], season, startDate: new Date(Date.now() + 86400000) } })).id;
    courseId = (await prisma.course.create({ data: { name: 'Registration course', programLevels: ['Demo'] } })).id;
    const offer = async (batch: number, slot: string) => (await prisma.class.create({ data: {
      courseId, programId, programLevel: 'Demo', batch, slot, name: 'Test ' + batch + slot, schedule: 'Tuesday',
      capacity: 2, students: [], meetLink: 'https://example.invalid/private',
    } })).id;
    first = await offer(1, 'Morning');
    alternate = await offer(1, 'Evening');
    second = await offer(2, 'Morning');
    await prisma.pricingConfig.create({ data: { ...price, label: 'Test price', description: 'Test' } });
  });
  beforeEach(() => { Object.assign(mock, { userId: 'officer', role: 'CUSTOMER_SUPPORT', delivery: true, token: '' }); });
  afterAll(async () => { vi.unstubAllEnvs(); await prisma.$disconnect(); });

  it('blocks unauthorised roles and switches off both endpoints on main', async () => {
    mock.userId = '';
    expect((await deskGet(request())).status).toBe(401);
    mock.userId = 'observer';
    mock.role = 'SUPERVISOR';
    expect((await staff(input())).status).toBe(403);
    vi.stubEnv('COOLIFY_BRANCH', 'main');
    try {
      expect((await deskGet(request())).status).toBe(404);
      expect((await show(randomUUID())).status).toBe(404);
    } finally { vi.stubEnv('COOLIFY_BRANCH', 'develop'); }
  });

  it('saves siblings and batches once without recipients, payments, roster or seats', async () => {
    const before = await counts();
    const data = input();
    const id = await create(data);
    expect(await create(data)).toBe(id);
    expect((await staff({ ...data, requestId: randomUUID() })).status).toBe(409);
    expect(await counts()).toEqual(before);
    expect(mock.token).toBe('');
    const details = await (await deskGet(request(id))).json();
    expect(details.items).toHaveLength(3);
    expect(details.phone).toBe('+2348012345678');
    expect(details.items.filter((i: any) => i.status === 'Payment reported')).toHaveLength(1);
    expect((await show(id)).status).toBe(403);
    const invalid = input();
    invalid.learners[0].selections[0] = { ...price, offerId: first, alternatives: [second] };
    expect((await staff(invalid)).status).toBe(409);
    expect((await staff({ ...input(), phone: '' })).status).toBe(400);
  });

  it('rejects undelivered, expired, misdirected and replayed links, and invalidates sessions on exit', async () => {
    const id = await create(input());
    const other = await create(input());
    mock.delivery = false;
    expect((await send(id)).status).toBe(502);
    expect((await verify(id)).status).toBe(403);
    mock.delivery = true;
    expect(await (await send(id)).json()).toEqual({ sent: true });
    expect((await send(id)).status).toBe(429);
    expect((await verify(other)).status).toBe(403);
    await prisma.admissionRegistration.update({ where: { id }, data: { linkExpiresAt: new Date(0), lastSentAt: null } });
    expect((await verify(id)).status).toBe(403);
    const cookie = await signIn(id);
    expect((await verify(id)).status).toBe(403);
    expect((await show(other, cookie)).status).toBe(403);
    const view = await show(id, cookie);
    expect(view.headers.get('cache-control')).toContain('no-store');
    expect(await view.text()).not.toMatch(/private|sessionHash|contact|email|studentId|familyId|dateOfBirth|meetLink/);
    expect((await parent({ action: 'exit', id }, cookie)).status).toBe(200);
    expect((await show(id, cookie)).status).toBe(403);
  });

  it('changes only approved unpaid choices, checks revisions and preserves a sibling when reporting a payment', async () => {
    const id = await create(input());
    const before = await counts();
    const cookie = await signIn(id);
    const current = await (await show(id, cookie)).json();
    const one = current.items.find((i: any) => i.learner === 'One Child' && i.batch === 1);
    const edit = { action: 'edit', id, revision: 1, selectionId: one.id, offerId: alternate };
    expect((await parent({ ...edit, offerId: second }, cookie)).status).toBe(409);
    expect((await parent(edit, cookie)).status).toBe(200);
    expect((await parent(edit, cookie)).status).toBe(409);
    const updated = await (await parent({ ...edit, action: 'report', revision: 2 }, cookie)).json();
    expect(updated.items.find((i: any) => i.id === one.id)).toMatchObject({ status: 'Payment reported', alternatives: [] });
    expect(updated.items.find((i: any) => i.learner === 'Two Child').status).toBe('Unpaid');
    expect((await parent({ ...edit, revision: 3, offerId: first }, cookie)).status).toBe(409);
    expect((await staff({ action: 'revoke', confirmed: true, id, revision: 3 })).status).toBe(200);
    expect((await show(id, cookie)).status).toBe(403);
    expect((await send(id)).status).toBe(409);
    expect(await counts()).toEqual(before);
  });

  it('checks live offers, quotes and access expiry', async () => {
    const id = await create(input());
    const cookie = await signIn(id);
    await prisma.class.update({ where: { id: alternate }, data: { isArchived: true } });
    const item = (await (await show(id, cookie)).json()).items.find((i: any) => i.batch === 1);
    expect(item.alternatives).toHaveLength(0);
    const edit = { action: 'edit', selectionId: item.id, revision: 1, id, offerId: alternate };
    expect((await parent(edit, cookie)).status).toBe(409);
    await prisma.class.update({ where: { id: alternate }, data: { isArchived: false } });
    const where = { priceType: price.priceType };
    await prisma.pricingConfig.update({ where, data: { amount: 62000 } });
    expect((await parent(edit, cookie)).status).toBe(409);
    await prisma.pricingConfig.update({ where, data: { amount: price.amount } });
    await prisma.admissionRegistration.update({ where: { id }, data: { sessionEndsAt: new Date(0) } });
    expect((await show(id, cookie)).status).toBe(403);
  });

  it('binds returning families to their portal and rejects different, moved and revoked relationships', async () => {
    const data = input();
    const owner = await family(data.email);
    const other = await family(randomUUID() + '@example.invalid');
    expect((await staff(data)).status).toBe(409);
    const { guardian } = await (await staff({ action: 'lookup', email: data.email })).json();
    expect(guardian.id).toBe(owner.guardianId);
    const learner = { ...data.learners[0], studentId: owner.studentId };
    const form = { ...data, guardianId: guardian.id, learners: [learner, data.learners[1]] };
    expect((await staff({ ...form, learners: [{ ...learner, studentId: other.studentId }] })).status).toBe(409);
    const id = await create(form);
    expect((await send(id)).status).toBe(409);
    mock.role = 'PARENT';
    mock.userId = other.userId;
    expect((await show(id)).status).toBe(403);
    mock.userId = owner.userId;
    expect((await show(id)).status).toBe(200);
    expect((await (await dashboard(request())).json()).registrations).toMatchObject([{ id }]);
    await prisma.student.update({ where: { id: owner.studentId }, data: { familyId: other.familyId } });
    expect((await show(id)).status).toBe(403);
    expect((await (await dashboard(request())).json()).registrations).toEqual([]);
    await prisma.student.update({ where: { id: owner.studentId }, data: { familyId: owner.familyId } });
    await prisma.parentGuardian.update({ where: { id: owner.guardianId }, data: { isActive: false } });
    expect((await show(id)).status).toBe(403);
  });

  it('restricts linking a confirmed purchase to Admin and switches to authorised family access without double counting', async () => {
    const data = input();
    const id = await create(data);
    const cookie = await signIn(id);
    const owner = await family(data.email);
    const { familyId, studentId } = owner;
    const enrollment = await prisma.programEnrollment.create({ data: {
      studentId, programId, requestedCourseId: courseId, status: 'WAITLIST', paymentStatus: 'PENDING',
    } });
    const allocation = await prisma.enrollmentPaymentRecord.create({ data: {
      familyId, studentId, enrollmentId: enrollment.id, amountConfirmed: price.amount, source: 'EXISTING_FAMILY',
    } });
    const reference = await prisma.$transaction(tx => recordPurchase(tx, [allocation], price.amount, 'officer'));
    const attach = { action: 'attach', confirmed: true, revision: 1, id, reference };
    expect((await staff(attach)).status).toBe(403);
    mock.role = 'ADMIN';
    expect((await staff(attach)).status).toBe(409);
    await prisma.programEnrollment.update({ where: { id: enrollment.id }, data: { paymentStatus: 'CONFIRMED' } });
    const before = await counts();
    expect((await staff(attach)).status).toBe(200);
    expect((await staff(attach)).status).toBe(409);
    expect(await counts()).toEqual(before);
    expect((await show(id, cookie)).status).toBe(403);
    mock.role = 'PARENT';
    mock.userId = owner.userId;
    const rows = (await (await show(id)).json()).items;
    expect(rows.map((i: any) => i.status).sort()).toEqual(['Awaiting placement', 'Payment reported', 'Unpaid']);
    await prisma.programEnrollment.update({ where: { id: enrollment.id }, data: { status: 'ASSIGNED', classId: first } });
    const placed = await (await show(id)).json();
    expect(placed.items.some((i: any) => i.status === 'Placed')).toBe(true);
    expect(JSON.stringify(placed)).not.toContain('meetLink');
  });
});
