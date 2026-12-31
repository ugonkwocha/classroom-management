import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import prisma from '@/lib/prisma';
import { GET as deskGet, POST as deskPost } from '@/app/api/portal/admissions/registrations/route';
import { GET as queueGet, POST as queuePost } from '@/app/api/portal/admissions/registrations/follow-ups/route';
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
const queue = (body: object) => queuePost(request('', body));
const detail = async (id: string) => (await deskGet(request(id))).json();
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
    expect((await queueGet(request())).status).toBe(401);
    mock.userId = 'observer';
    mock.role = 'SUPERVISOR';
    expect((await staff(input())).status).toBe(403);
    expect((await queue({ action: 'search' })).status).toBe(403);
    vi.stubEnv('COOLIFY_BRANCH', 'main');
    try {
      expect((await deskGet(request())).status).toBe(404);
      expect((await queueGet(request())).status).toBe(404);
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
    mock.role = 'CUSTOMER_SUPPORT';
    mock.userId = 'officer';
    expect(await detail(id)).toMatchObject({ restricted: true, reminders: [{ nextAt: null }] });
    expect((await contact(id, 1, 'No response')).status).toBe(409);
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
    const followUps = (await detail(id)).reminders[0];
    expect(followUps.unpaid).toHaveLength(1);
    expect(followUps.reported).toHaveLength(1);
    mock.role = 'PARENT';
    mock.userId = owner.userId;
    const rows = (await (await show(id)).json()).items;
    expect(rows.map((i: any) => i.status).sort()).toEqual(['Awaiting placement', 'Payment reported', 'Unpaid']);
    await prisma.programEnrollment.update({ where: { id: enrollment.id }, data: { status: 'ASSIGNED', classId: first } });
    const placed = await (await show(id)).json();
    expect(placed.items.some((i: any) => i.status === 'Placed')).toBe(true);
    expect(JSON.stringify(placed)).not.toContain('meetLink');
  });

  const contact = (id: string, revision: number, outcome: string, extra: object = {}) =>
    queue({ action: 'contact', programId, revision, id, outcome, channel: 'WhatsApp', version: 0, ...extra });

  it('shares promised dates across officers, rejects stale edits and keeps staff notes private', async () => {
    const data = input();
    const id = await create({ ...data, whatsapp: { sameAsPhone: true, number: '', countryCode: 'NG', consentFor: '+2348012345678' } });
    const before = await counts();
    const cookie = await signIn(id);
    const original = await detail(id);
    expect(original.whatsappNumber).toBe('+2348012345678');
    const group = original.reminders[0];
    expect(group.attempts).toBe(0);
    expect(Date.parse(group.nextAt) - Date.parse(original.createdAt)).toBe(86400000);
    expect(group.history).toHaveLength(0);
    const future = new Date(Date.now() + 3 * 86400000).toISOString();
    expect((await contact(id, 1, 'Payment promised')).status).toBe(400);
    expect((await contact(id, 1, 'Call back', { nextAt: new Date(0).toISOString() })).status).toBe(400);
    expect((await contact(id, 1, 'No response', { occurredAt: future })).status).toBe(400);
    expect((await contact(id, 1, 'Payment promised', { nextAt: future, note: 'Internal Friday note' })).status).toBe(200);
    mock.userId = 'second-officer';
    expect((await contact(id, 1, 'No response')).status).toBe(409);
    const search = await (await queue({ action: 'search', query: data.email, filter: 'scheduled' })).json();
    expect(search.rows).toHaveLength(1);
    expect(search.rows[0]).toMatchObject({ id, nextAt: future, unpaid: 2, reported: 1, lastContact: { outcome: 'Payment promised' } });
    expect(search.counts).toMatchObject({ review: 1, all: 1, scheduled: 1, due: 0 });
    expect(JSON.stringify(search)).not.toContain('Internal Friday note');
    expect((await detail(id)).reminders[0].history[0].note).toBe('Internal Friday note');
    expect((await contact(id, 2, 'Call back', { nextAt: future, channel: 'Phone' })).status).toBe(200);
    expect((await prisma.registrationContactEvent.findMany({ where: { registrationId: id } })).map(e => e.staffId).sort())
      .toEqual(['officer', 'second-officer']);
    expect(await (await show(id, cookie)).text()).not.toMatch(/Internal Friday|officer|reminders|whatsappNumber|staffName/);
    mock.role = 'PARENT';
    expect((await queueGet(request())).status).toBe(403);
    expect((await contact(id, 3, 'Closed', { note: 'Private' })).status).toBe(403);
    expect(await counts()).toEqual(before);
  });

  it('closes on the third unsuccessful contact and reopens without removing history or changing access', async () => {
    const data = input();
    const id = await create(data);
    const cookie = await signIn(id);
    for (let revision = 1; revision <= 3; revision++) {
      expect((await contact(id, revision, revision === 2 ? 'Unreachable' : 'No response')).status).toBe(200);
    }
    const result = (await detail(id)).reminders[0];
    expect(result).toMatchObject({ attempts: 3, nextAt: null, closedReason: 'Unsuccessful attempt limit reached' });
    expect((await contact(id, 4, 'No response')).status).toBe(409);
    expect((await contact(id, 4, 'Reopened', { note: 'Back' })).status).toBe(409);
    expect((await contact(id, 4, 'Reopened', { note: 'Parent returned', permission: true })).status).toBe(200);
    const reset = (await detail(id)).reminders[0];
    expect(reset).toMatchObject({ attempts: 0, closedReason: null });
    expect(reset.history).toHaveLength(4);
    expect((await contact(id, 5, 'Closed')).status).toBe(400);
    expect((await contact(id, 5, 'Closed', { note: 'Family travelling' })).status).toBe(200);
    expect((await show(id, cookie)).status).toBe(200);
    expect((await staff({ action: 'revoke', id, revision: 6, confirmed: true })).status).toBe(200);
    expect((await contact(id, 7, 'Reopened', { note: 'Test', permission: true })).status).toBe(409);
  });

  it('pauses only reported items, protects Admin review and never creates payment records', async () => {
    const id = await create(input());
    const before = await counts();
    const group = (await detail(id)).reminders[0];
    expect(group.reported).toHaveLength(1);
    const [firstId, secondId] = group.unpaid;
    const report = 'Transfer reported';
    expect((await contact(id, 1, report, { selectionIds: ['unknown'] })).status).toBe(409);
    expect((await contact(id, 1, report, { selectionIds: [firstId, firstId] })).status).toBe(409);
    expect((await contact(id, 1, report, { selectionIds: [firstId] })).status).toBe(200);
    expect((await detail(id)).reminders[0]).toMatchObject({ unpaid: [secondId], nextAt: group.nextAt });
    expect((await contact(id, 2, report, { selectionIds: [secondId] })).status).toBe(200);
    expect((await detail(id)).reminders[0].nextAt).toBeNull();
    expect((await contact(id, 3, 'No response')).status).toBe(409);
    const back = { selectionIds: [firstId, secondId], note: 'Parent corrected their report.' };
    expect((await contact(id, 3, 'Return to unpaid', back)).status).toBe(403);
    mock.role = 'ADMIN';
    expect((await contact(id, 3, 'Return to unpaid', { ...back, note: '' })).status).toBe(400);
    expect((await contact(id, 3, 'Return to unpaid', back)).status).toBe(200);
    expect((await detail(id)).reminders[0]).toMatchObject({ unpaid: group.unpaid, reported: group.reported });
    expect(await counts()).toEqual(before);
  });

  it('honours a stop across registrations and keeps repermission specific to the returning case', async () => {
    const data = input();
    const id = await create(data);
    expect((await contact(id, 1, 'Stop contact')).status).toBe(200);
    const other = input();
    other.email = data.email;
    other.learners.forEach(l => { l.lastName = 'Sibling'; });
    const otherId = await create(other);
    expect((await detail(otherId)).reminders[0]).toMatchObject({ stopped: true, nextAt: null });
    expect((await contact(otherId, 1, 'Spoke with parent')).status).toBe(409);
    expect((await contact(id, 2, 'Reopened', { permission: true, note: 'Parent agreed today' })).status).toBe(200);
    expect((await detail(id)).reminders[0].stopped).toBe(false);
    expect((await detail(otherId)).reminders[0].stopped).toBe(true);
  });

  it('keeps programmes independent and rejects simultaneous contact logs for one revision', async () => {
    const data = input();
    const programme = await prisma.program.findUniqueOrThrow({ where: { id: programId } });
    const other = await prisma.program.create({ data: { type: programme.type, season: programme.season,
      batches: 1, name: 'Second term', year: 2036, slots: ['Morning'], startDate: programme.startDate } });
    const extra = await prisma.class.create({ data: { courseId, programId: other.id, programLevel: 'Demo', batch: 1,
      slot: 'Morning', name: 'Second term class', schedule: 'Monday', capacity: 2, students: [] } });
    data.learners[0].selections.push({ ...price, offerId: extra.id, alternatives: [] });
    const id = await create(data);
    const results = await Promise.all([contact(id, 1, 'No response'), contact(id, 1, 'No response')]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await contact(id, 2, 'Message sent')).status).toBe(200);
    const groups = (await detail(id)).reminders;
    const primary = groups.find(g => g.policy.programId === programId);
    expect(primary.history).toHaveLength(2);
    expect(primary.attempts).toBe(1);
    expect(groups.find(g => g.policy.programId === other.id)).toMatchObject({ attempts: 0, history: [], reported: [] });
    const visible = await (await queue({ action: 'search', query: data.email, programId: other.id })).json();
    expect(visible.rows).toMatchObject([{ id, unpaid: 1, reported: 0, programmes: ['Second term · 2036'] }]);
    expect((await contact(id, 3, 'Transfer reported', { programId: other.id, selectionIds: primary.unpaid })).status).toBe(409);
    expect((await contact(id, 3, 'Spoke with parent')).status).toBe(200);
    expect((await detail(id)).reminders.find(g => g.policy.programId === programId).attempts).toBe(0);
  });

  it('keeps a future appointment across interim contacts, allows a new date and resumes the interval after it is due', async () => {
    const id = await create(input());
    const promise = new Date(Date.now() + 3 * 86400000).toISOString();
    const replacement = new Date(Date.now() + 4 * 86400000).toISOString();
    expect((await contact(id, 1, 'Payment promised', { nextAt: promise })).status).toBe(200);
    mock.userId = 'second-officer';
    expect((await contact(id, 2, 'Message sent')).status).toBe(200);
    const group = (await detail(id)).reminders[0];
    expect(group).toMatchObject({ nextAt: promise, hasCustomDate: true, attempts: 0 });
    expect(group.history[0].nextAt).toBe(promise);
    expect((await contact(id, 3, 'No response')).status).toBe(200);
    expect((await detail(id)).reminders[0]).toMatchObject({ nextAt: promise, attempts: 1 });
    expect((await contact(id, 4, 'Call back')).status).toBe(400);
    expect((await contact(id, 4, 'Call back', { nextAt: replacement })).status).toBe(200);
    expect((await detail(id)).reminders[0].nextAt).toBe(replacement);
    await prisma.registrationFollowUp.update({
      where: { registrationId_programId: { registrationId: id, programId } },
      data: { nextAt: new Date(Date.now() - 60000) },
    });
    expect((await detail(id)).reminders[0].due).toBe(true);
    expect((await contact(id, 5, 'Message sent')).status).toBe(200);
    const resumed = (await detail(id)).reminders[0];
    expect(resumed).toMatchObject({ hasCustomDate: false, due: false });
    expect(Date.parse(resumed.nextAt) - Date.parse(resumed.lastContact.occurredAt)).toBe(86400000);
  });

  it('preserves archived history and isolates example follow-ups from mail, purchases and parent access', async () => {
    const before = await counts();
    const data = input();
    const id = await create(data);
    await prisma.admissionRegistration.update({ where: { id }, data: { isExample: true } });
    expect((await detail(id)).isExample).toBe(true);
    expect((await send(id)).status).toBe(409);
    expect(mock.token).toBe('');
    expect((await show(id)).status).toBe(403);
    expect((await contact(id, 1, 'No response')).status).toBe(200);
    mock.role = 'SUPERADMIN';
    expect((await staff({ action: 'attach', id, confirmed: true, revision: 2, reference: 'PUR-123' })).status).toBe(403);
    const matches = async () => (await (await queue({ action: 'search', query: data.email })).json()).counts.all;
    expect(await matches()).toBe(1);
    await prisma.admissionRegistration.update({ where: { id }, data: { archivedAt: new Date() } });
    expect(await matches()).toBe(0);
    expect((await deskGet(request(id))).status).toBe(403);
    expect((await contact(id, 2, 'Message sent')).status).toBe(403);
    expect(await prisma.registrationContactEvent.count({ where: { registrationId: id } })).toBe(1);
    expect(await counts()).toEqual(before);
  });

  it('reschedules open work by programme while preserving promises and previously closed cases', async () => {
    const data = input();
    const id = await create(data);
    const promised = await create(input());
    const exhausted = await create(input());
    const when = new Date(Date.now() + 86400000).toISOString();
    expect((await contact(promised, 1, 'Payment promised', { nextAt: when })).status).toBe(200);
    expect((await contact(exhausted, 1, 'No response')).status).toBe(200);
    await prisma.admissionRegistration.update({ where: { id }, data: { createdAt: new Date(Date.now() - 7200000) } });
    const update = { action: 'policy', programId, intervalHours: 1, maxAttempts: 1, version: 0 };
    expect((await queue(update)).status).toBe(403);
    mock.role = 'ADMIN';
    expect((await queue({ ...update, intervalHours: 0 })).status).toBe(400);
    expect((await queue({ ...update, maxAttempts: 2.5 })).status).toBe(400);
    expect((await queue(update)).status).toBe(200);
    expect((await queue(update)).status).toBe(409);
    const changed = await (await queue({ action: 'search', programId, filter: 'due', query: data.email })).json();
    expect(changed.rows.map(r => r.id)).toEqual([id]);
    expect((await detail(promised)).reminders[0].nextAt).toBe(when);
    expect((await detail(exhausted)).reminders[0].nextAt).toBeNull();
    expect((await contact(id, 1, 'No response')).status).toBe(409);
    expect((await contact(id, 1, 'No response', { version: 1 })).status).toBe(200);
    expect((await detail(id)).reminders[0].nextAt).toBeNull();
    mock.role = 'SUPERADMIN';
    expect((await queue({ ...update, version: 1, maxAttempts: 3, intervalHours: 24 })).status).toBe(200);
    expect((await detail(exhausted)).reminders[0].nextAt).toBeNull();
    expect((await detail(id)).reminders[0].nextAt).toBeNull();
  });

  it('prepares the six follow-ups once, leaving unrelated families alone', async () => {
    const action = { action: 'prepareFamilies', confirmed: true };
    expect((await queue(action)).status).toBe(403);
    mock.role = 'ADMIN';
    expect((await queue(action)).status).toBe(403);
    mock.role = 'SUPERADMIN';
    expect((await queue({ ...action, confirmed: false })).status).toBe(403);
    expect((await queue(action)).status).toBe(409);
    const season = (await prisma.seasonOption.findFirstOrThrow()).code;
    const programme = await prisma.program.create({ data: { type: 'WEEKEND_CLUB', batches: 1, name: 'January Weekend',
      year: 2027, slots: ['Morning'], season, startDate: new Date(Date.now() + 86400000) } });
    const ids: string[] = [];
    for (const name of ['Python 101', 'Scratch 102']) {
      const course = await prisma.course.upsert({ where: { name }, update: {}, create: { name, programLevels: ['Demo'] } });
      ids.push((await prisma.class.create({ data: { name, courseId: course.id, programId: programme.id,
        programLevel: 'Demo', batch: 1, slot: 'Morning', schedule: 'Saturday', capacity: 10, students: [] } })).id);
    }
    for (const [priceType, label, amount] of [['FULL_PRICE', 'Full Price', 60000], ['SIBLING_DISCOUNT', 'Sibling Discount', 56000]] as const) {
      await prisma.pricingConfig.upsert({ where: { priceType }, update: { label, amount, isActive: true },
        create: { priceType, label, amount, description: 'Price' } });
    }
    const previous = (name: string, email: string, names: string[]) => create({ ...input(), name, email, phone: '+12025550144', country: 'US',
      learners: names.map((full, i) => ({ firstName: full.split(' ')[0], lastName: full.split(' ')[1],
        selections: [{ ...price, offerId: ids[i] }] })) });
    const a = await previous('QA 2E2A · Fictional family', 'admissions-2e2a-b02bc91@example.invalid', ['DemoOne RegistrationQA', 'DemoTwo RegistrationQA']);
    const b = await previous('QA 2E2B · Fictional family', 'followup-2e2b-1231@example.invalid', ['Alpha Followuptest', 'Beta Followuptest']);
    await staff({ action: 'revoke', id: a, revision: 1, confirmed: true });
    for (let i = 1; i <= 15; i++) {
      expect((await contact(b, i, i === 15 ? 'Closed' : 'Message sent', { programId: programme.id, note: 'Done' })).status).toBe(200);
    }
    const unrelated = await create(input());
    const before = await counts();
    const result = await queue(action);
    expect(await result.json()).toEqual({ created: 6, archived: 2 });
    expect((await queue(action)).status).toBe(409);
    expect(await counts()).toEqual(before);
    expect((await deskGet(request(unrelated))).status).toBe(200);
    expect(await prisma.registrationContactEvent.count({ where: { registrationId: b } })).toBe(15);
    mock.role = 'CUSTOMER_SUPPORT';
    const list = await (await queue({ action: 'search', programId: programme.id })).json();
    expect(list.counts).toEqual({ all: 6, due: 2, scheduled: 2, review: 2, closed: 1, paid: 0 });
    const mixed = await detail(list.rows.find((r: any) => r.name === 'Ibrahim Bello').id);
    expect(mixed.items.find((i: any) => i.learner === 'Zainab Bello').status).toBe('Payment reported');
    expect(mixed.items.find((i: any) => i.learner === 'Yusuf Bello').status).toBe('Unpaid');
    expect(mixed.reminders[0].history[0].outcome).toBe('Transfer reported');
    expect(mixed.reminders[0].hasCustomDate).toBe(true);
  });
});
