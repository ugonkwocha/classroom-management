import { createHash, randomUUID } from 'node:crypto';
import { createRegistration, recordInclude, registrationView, staffDetail } from '@/lib/admission-registration';
import { registrationQueue } from '@/lib/registration-follow-ups';
import { POST as placementPost, GET as placementGet, type PlacementPreview } from '@/app/api/portal/admissions/placements/route';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_COOKIE_NAME, generateToken } from '@/lib/auth';
import { sendClassAssignmentEmail } from '@/lib/email';
import { cmsAdmissions } from '@/lib/zoho-cms-admissions';
import { invoiceTab } from '@/lib/zoho-queue';
import { POST as importRegistration } from '@/app/api/confirmed-registrations/import/route';
import { PATCH as correctImport } from '@/app/api/confirmed-registrations/[id]/route';
import { POST as recordReturning } from '@/app/api/returning-customer-enrollments/route';
import { POST as paidFamily } from '@/app/api/families/[id]/paid-enrollments/route';
import { syncPaymentRecordToCrm } from '@/lib/fluent-crm-sync';
import { PUT as updateEnrollment, DELETE as deleteEnrollment } from '@/app/api/enrollments/[id]/route';
import { GET as admissions } from '@/app/api/portal/admissions/route';
import { GET as queueGet, POST as queuePost } from '@/app/api/portal/admissions/invoices/route';
import { connection, pollInvoices, refreshConnection } from '@/lib/zoho-workspace';
import { openTrial } from '@/lib/zoho-trial-store';
import prisma from '@/lib/prisma';
import { GET, POST } from '@/app/api/portal/admissions/zoho/route';

vi.mock('@/lib/email', () => ({ sendClassAssignmentEmail: vi.fn() }));
const send = vi.mocked(sendClassAssignmentEmail);
vi.mock(import('@/lib/admissions-review-environment'), async original => ({
  ...await original(), zohoTrialOrganizationDigest: createHash('sha256').update('7654321').digest('hex'),
}));
const origin = 'https://staging.9jacodekids.com';
const input = { action: 'connect', organizationId: '7654321', clientId: 'fictional-client', clientSecret: 'fictional-secret',
  code: 'fictional-code', confirmed: true, remember: true };
const grant = { access_token: 'fictional-access', expires_in: 3600 };
const profile = { code: 0, organization: { name: 'Practice Studio', organization_id: input.organizationId } };
const previous = { invoice_id: '80123456', invoice_number: 'OLD-1', customer_name: 'Earlier payer',
  total: 120000, balance: 0, currency_code: 'NGN', status: 'paid' };
const paid = { ...previous, invoice_id: '99123', invoice_number: 'NEW-2', customer_name: 'Current payer' };
const pages = (extra = true) => ({ code: 0, invoices: extra ? [previous, paid] : [previous] });
const stub = vi.fn();
const returns = (data: object, status = 200) => stub.mockResolvedValueOnce(Response.json(data, { status }));
const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);
let owner: Awaited<ReturnType<typeof prisma.user.create>>;
let login = '';
let device = '';
let counter = 0;

function request(body?: object, auth = login, deviceCookie = device) {
  return new NextRequest(origin + '/api/portal/admissions/zoho', { method: body ? 'POST' : 'GET',
    headers: { origin, 'content-type': 'application/json', 'x-forwarded-for': 'drill-' + counter,
      cookie: [AUTH_COOKIE_NAME + '=' + auth, deviceCookie].filter(Boolean).join('; ') },
    body: body && JSON.stringify(body) });
}
const post = (body: object) => POST(request(body));
const status = async () => (await GET(request())).json();
const stored = () => prisma.privateZohoConnection.findUnique({ where: { ownerId: owner.id } });
async function connect() {
  returns({ ...grant, refresh_token: 'fictional-refresh' }); returns(profile);
  const pending = await post(input);
  const { view } = await pending.json();
  expect(view).toMatchObject({ stage: 'confirm', remembered: true });
  expect(JSON.stringify(view)).not.toContain('fictional-');
  expect(await stored()).toBeNull();
  returns(pages(false));
  const response = await post({ action: 'confirm', confirmation: view.confirmation });
  expect(response.status).toBe(200);
  const cookie = response.cookies.getAll()[0];
  expect(cookie).toMatchObject({ secure: true, httpOnly: true, sameSite: 'strict', path: '/', maxAge: 2592000 });
  expect(cookie.name).toMatch(/^__Host-/);
  device = cookie.name + '=' + cookie.value;
  const result = await response.text();
  expect(result).not.toMatch(/fictional-|Earlier payer|OLD-1|80123456/);
  expect(JSON.parse(result).view).toMatchObject({ remembered: true, rows: [] });
  const record = await stored();
  expect(record).not.toBeNull();
  expect(JSON.stringify(record)).not.toMatch(/fictional-|Earlier payer|OLD-1|80123456|7654321/);
  expect(JSON.stringify(record)).not.toContain(cookie.value);
}

async function paidRows(total = previous.total) {
  await connect();
  const { view } = await status();
  returns({ code: 0, invoices: pages().invoices.map(item => ({ ...item, total })) });
  const lookup = await post({ action: 'lookup', started: view.started, number: previous.invoice_number });
  expect(lookup.status).toBe(200);
  return (await lookup.json()).view.rows;
}

async function edit(caseKey: string, journey: string, revision: number, command: object) {
  const response = await post({ action: 'practice', caseKey, journey, revision, command });
  expect(response.status).toBe(200);
  return (await response.json()).view;
}

async function signBackIn(invoices = pages()) {
  advance(5000);
  login = generateToken(owner);
  expect(await status()).toEqual({ view: null, resumable: true });
  returns(grant); returns(profile); returns(invoices);
  const response = await post({ action: 'resume' });
  expect(response.status).toBe(200);
  return (await response.json()).view.rows;
}

const cms = (key: string, command: object, version: string | null = null) =>
  post({ action: 'cms', caseKey: key, version, command });
async function directory() {
  await prisma.pricingConfig.upsert({ where: { priceType: 'FULL_PRICE' }, update: { isActive: true, amount: 60000 },
    create: { priceType: 'FULL_PRICE', label: 'Standard', amount: 60000, description: 'Test' } });
  const family = await prisma.family.create({ data: {
    displayName: 'Household ' + counter,
    guardians: { create: { firstName: 'Jane', lastName: 'Valid' + counter, isPrimary: true,
      email: 'guardian@example.invalid', emailNormalized: 'private' + counter + '@example.invalid', phoneNormalized: '2348011233445' } },
    students: { create: [{ firstName: 'Ayo', lastName: 'Family' }, { firstName: 'Obi', lastName: 'Family' }] },
  }, include: { guardians: true, students: true } });
  const course = await prisma.course.create({ data: { name: 'Code course ' + counter, programLevels: ['Basic'], emailTemplate: { create: { subject: 'Hi', body: 'Welcome' } } } });
  const program = await prisma.program.create({ data: {
    name: 'Club ' + counter, season: (await prisma.seasonOption.findFirstOrThrow()).code, year: 2027,
    startDate: new Date(), batches: 2, slots: ['Noon'], type: 'HOLIDAY_CAMP',
    batchSchedules: { create: { batchNumber: 2, startDate: new Date(Date.now() - 8 * 86400000) } },
  } });
  const group = await prisma.class.create({ data: {
    name: 'Group ' + counter, programId: program.id, courseId: course.id, batch: 1, slot: 'Noon',
    capacity: 2, students: ['hidden-roster-id'], schedule: 'Monday', programLevel: 'Basic', meetLink: 'https://example.invalid/private',
  } });
  const { id: familyId } = family;
  const guardianId = family.guardians[0].id;
  const seats = family.students.map(s => ({ studentId: s.id, courseId: course.id, priceType: 'FULL_PRICE', priceAmount: 60000 }));
  const enrol = { kind: 'enrol' as const, familyId, guardianId, programId: program.id, batch: 1, seats, confirmed: true, staging: true as const };
  const place = { kind: 'place' as const, recipients: ['Guardian · guardian@example.invalid'], studentId: seats[0].studentId, classId: group.id };
  return { familyId, guardianId, enrol, place, group, seats };
}
const sharedSnapshot = () => Promise.all([
  prisma.family.findMany(), prisma.student.findMany(), prisma.parentGuardian.findMany(), prisma.class.findMany(),
  prisma.programEnrollment.findMany(), prisma.enrollmentPaymentRecord.count(), prisma.emailLog.count(),
  prisma.admissionsRehearsal.count(), prisma.accessEvent.count(), prisma.admissionPayment.count(), prisma.admissionPurchase.count(),
]);

describe.skipIf(process.env.ZOHO_INTEGRATION_TESTS !== '1')('Remembered private Zoho connection', () => {
  beforeAll(() => {
    const db = new URL(process.env.DATABASE_URL || '');
    if (db.hostname !== '127.0.0.1' || db.pathname !== '/academy_zoho_test') throw Error('Use only the local Zoho drill database.');
  });
  const teammates: string[] = [];
  beforeEach(async () => {
    teammates.length = 0;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubEnv('COOLIFY_BRANCH', 'develop');
    vi.stubEnv('ADMISSIONS_REVIEW', '');
    vi.stubEnv('MFA_ENFORCE_AFTER', '');
    vi.stubGlobal('fetch', stub.mockReset());
    send.mockReset().mockImplementation(async ({ recipients }) => recipients.map(() => ({ success: true, messageId: 'local' })));
    owner = await prisma.user.create({ data: { email: 'zoho-' + (++counter) + '@example.invalid',
      firstName: 'Test', lastName: 'Owner', password: 'unused', role: 'SUPERADMIN' } });
    login = generateToken(owner);
    device = '';
  });
  afterEach(async () => {
    vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
    const actors = [owner.id, ...teammates];
    await prisma.accessEvent.deleteMany({ where: { actorId: { in: actors } } });
    await prisma.user.deleteMany({ where: { id: { in: actors } } });
  });
  afterAll(async () => { await prisma.$disconnect(); });

  const queue = (body?: object, auth = login, browser = '') =>
    (body ? queuePost : queueGet)(request(body, auth, browser));
  const promote = async (shared = true, results = pages()) => {
    returns(grant); returns(profile); returns(results);
    const response = await queue({ action: 'activate', confirmed: true, shared }, login, device);
    expect(response.status).toBe(200);
    expect(await stored()).toBeNull();
    return (await queue()).json();
  };
  const colleague = async (role: 'ADMIN' | 'SUPERADMIN' | 'CUSTOMER_SUPPORT' | 'SUPERVISOR' | 'PARENT' | 'TUTOR' | 'STUDENT') => {
    const user = await prisma.user.create({ data: { role, firstName: 'Test', lastName: role,
      email: 'team-' + counter + '-' + role + '@example.invalid', password: 'unused' } });
    teammates.push(user.id);
    return { user, token: generateToken(user) };
  };

  async function handoff() {
    const { group } = await directory();
    const programId = group.programId;
    await prisma.programBatchSchedule.updateMany({ where: { programId }, data: { startDate: new Date() } });
    const second = await prisma.class.create({ data: { programId, batch: 2, slot: 'Noon', courseId: group.courseId,
      programLevel: 'Basic', schedule: 'Tuesday', capacity: 5, students: [], name: 'Next batch ' + counter } });
    const email = 'incoming-' + counter + '@example.invalid';
    const phone = '+234809' + String(7100000 + counter);
    const price = { priceType: 'FULL_PRICE', amount: 60000 };
    const registrationId = await prisma.$transaction(tx => createRegistration(tx, {
      name: 'Amaka Okafor', requestId: randomUUID(), approved: true, phone, email, country: 'NG',
      whatsapp: { sameAsPhone: true, countryCode: 'NG', number: '', consentFor: phone },
      learners: [
        { firstName: 'Chidinma', lastName: 'Okafor', dob: '2016-02-29', selections: [
          { ...price, offerId: group.id, reported: true }, { ...price, offerId: second.id }] },
        { firstName: 'Obi', lastName: 'Okafor', selections: [{ ...price, offerId: group.id }] },
      ],
    }, owner.id));
    const read = () => prisma.admissionRegistration.findUniqueOrThrow({ where: { id: registrationId }, include: recordInclude });
    const row = await read();
    const support = await colleague('CUSTOMER_SUPPORT');
    const grantDuty = () => prisma.supportPaymentDuty.create({ data: { userId: support.user.id, grantedById: owner.id } });
    const bills = [ { ...paid, customer_name: 'Okafor Amaka' },
      { ...paid, invoice_id: '99124', invoice_number: 'NEW-3', total: 60000, customer_name: 'Amaka Okafor' },
      { ...paid, invoice_id: '99125', invoice_number: 'NEW-4', total: 60000, customer_name: 'Other Payer' }];
    await connect();
    const start = await promote(true, { code: 0, invoices: bills });
    const lookup = { registrationId, revision: row.revision, action: 'registrationMatches', accessKey: start.access.accessKey };
    const picks = row.learners.flatMap(l => l.selections.map(s => ({ id: s.id, priceType: s.priceType, priceAmount: s.quotedAmount })));
    const buy = { ...lookup, action: 'registrationEnrol', caseKey: start.view.rows.find(r => r.number === 'NEW-2').caseKey,
      selections: picks.slice(0, 2), confirmed: true };
    return { email, row, group, second, read, support, grantDuty, lookup, buy, bills, picks, invoices: start.view.rows };
  }

  it('reviews ambiguous matches, activates two batches once, places by enrolment and keeps the sibling unpaid', async () => {
    const { email, group, read, support, grantDuty, lookup, buy, invoices, picks } = await handoff();
    const info = await (await queue(lookup, support.token)).json();
    expect(info.canEnrol).toBe(false);
    expect(info.invoices.map(i => i.number).sort()).toEqual(['NEW-2', 'NEW-3']);
    expect(JSON.stringify(info)).not.toMatch(/99123|Other Payer|fictional|NEW-4/);
    expect((await queue(buy, support.token)).status).toBe(403);
    await grantDuty();
    const before = await sharedSnapshot();
    for (const selections of [[picks[0]], [picks[0], picks[0]], [{ ...picks[0], priceAmount: 120000 }],
      [picks[0], { ...picks[1], id: 'unrelated' }]]) {
      expect((await queue({ ...buy, selections }, support.token)).status).toBe(409);
    }
    expect((await queue({ ...buy, confirmed: false }, support.token)).status).toBe(409);
    expect(await sharedSnapshot()).toEqual(before);
    const results = await Promise.all([queue(buy, support.token), queue(buy)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const receipt = await results.find(r => r.ok).json();
    expect(receipt.reference).toMatch(/^PUR-/);
    const after = await read();
    expect(after.guardianId).toBeTruthy();
    expect(after.revision).toBe(2);
    const students = await prisma.student.findMany({ where: { familyId: after.familyId } });
    expect(students).toHaveLength(1);
    expect(students[0].dateOfBirth.toISOString().slice(0,10)).toBe('2016-02-29');
    expect((await prisma.guardianWhatsAppPreference.findUniqueOrThrow({ where: { guardianId: after.guardianId } })).consentedAt).toBeTruthy();
    const payment = await prisma.admissionPayment.findUniqueOrThrow({ where: { purchaseId: receipt.reference }, include: { allocations: true } });
    expect(payment.allocations).toHaveLength(2);
    expect(payment.amountConfirmed).toBe(120000);
    expect(JSON.stringify(payment)).not.toMatch(/NEW-2|99123/);
    const detail = await staffDetail(prisma, after);
    expect(detail.items.map(i => i.status)).toEqual(['Awaiting placement','Awaiting placement','Unpaid']);
    expect(JSON.stringify(await registrationView(prisma, after))).not.toMatch(/NEW-2|99123|caseKey|enrollmentId|PUR-/);
    expect((await registrationQueue(prisma, { query: email })).rows[0].unpaid).toBe(1);
    expect(send).not.toHaveBeenCalled();
    const first = detail.placements[0];
    const place = (data: object) => placementPost(request({ ...first, ...data }, support.token));
    const preview = (await (await place({ action: 'inspect' })).json()).preview;
    const cmd = { action: 'place', classId: group.id, version: preview.version, recipients: preview.recipients,
      targetVersion: preview.choices.find(c => c.id === group.id).targetVersion };
    expect((await place(cmd)).status).toBe(200);
    expect((await place(cmd)).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(1);
    const linked = (await (await queue()).json()).view.rows.find(i => i.number === 'NEW-2');
    expect(linked.placement.learners.map(l => l.batch)).toEqual([1, 2]);
    expect(invoiceTab(linked, Date.now())).toBe('progress');
    const remaining = { ...buy, revision: 2, selections: [picks[2]] };
    expect((await queue(remaining)).status).toBe(409);
    const later = { ...remaining, caseKey: invoices.find(i => i.number === 'NEW-3').caseKey };
    expect((await queue(later, support.token)).status).toBe(200);
    expect((await read()).familyId).toBe(after.familyId);
    expect(await prisma.student.count({ where: { familyId: after.familyId } })).toBe(2);
    expect(await prisma.admissionPurchase.count({ where: { familyId: after.familyId } })).toBe(2);
    expect((await registrationQueue(prisma, { query: email, filter: 'paid' })).rows).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('requires an exact number for a different payer, reuses the returning learner and applies the selected rate', async () => {
    const { row, read, lookup, buy, invoices, picks } = await handoff();
    const later = { ...buy, caseKey: invoices.find(i => i.number === 'NEW-4').caseKey, selections: [picks[0]] };
    expect((await queue(later)).status).toBe(409);
    expect((await (await queue({ ...lookup, number: 'new-4' })).json()).invoices).toHaveLength(1);
    expect((await queue({ ...later, number: 'NEW-4' })).status).toBe(200);
    const early = { priceType: 'REG_SIBLING', label: 'Siblings', amount: 30000, description: 'Test' };
    await prisma.pricingConfig.create({ data: early });
    try {
      const first = await read();
      const selections = picks.slice(1).map(p => ({ ...p, priceType: early.priceType, priceAmount: early.amount }));
      const again = { ...buy, caseKey: invoices.find(i => i.number === 'NEW-3').caseKey, selections, revision: first.revision };
      expect((await queue(again)).status).toBe(200);
      const saved = await read();
      expect(saved.learners[0].studentId).toBe(first.learners[0].studentId);
      expect(saved.familyId).toBe(first.familyId);
      expect((await registrationView(prisma, saved)).items.map(i => i.amount)).toEqual([60000,30000,30000]);
      expect(await prisma.student.count({ where: { familyId: saved.familyId } })).toBe(2);
      expect(row.familyId).toBeNull();
    } finally { await prisma.pricingConfig.delete({ where: { priceType: early.priceType } }); }
  });

  it('refuses examples, changed registrations, unavailable classes and withdrawn invoices without partial writes', async () => {
    const { row, second, buy, lookup, read } = await handoff();
    const before = await sharedSnapshot();
    const where = { id: row.id };
    await prisma.admissionRegistration.update({ where, data: { isExample: true } });
    expect((await queue(lookup)).status).toBe(409);
    expect((await queue(buy)).status).toBe(409);
    await prisma.admissionRegistration.update({ where, data: { isExample: false } });
    expect((await queue({ ...buy, revision: 99 })).status).toBe(409);
    await prisma.class.update({ where: { id: second.id }, data: { isArchived: true } });
    expect((await queue(buy)).status).toBe(409);
    await prisma.class.update({ where: { id: second.id }, data: { isArchived: false, updatedAt: second.updatedAt } });
    advance(61000);
    returns(pages(false));
    expect((await queue(buy)).status).toBe(409);
    expect((await read()).familyId).toBeNull();
    expect(await sharedSnapshot()).toEqual(before);
  });

  it('hides registration suggestions in private mode and rejects stale shared screens and revoked duties', async () => {
    const { buy, lookup, support, grantDuty } = await handoff();
    await grantDuty();
    expect((await (await queue(lookup, support.token)).json()).canEnrol).toBe(true);
    await prisma.supportPaymentDuty.delete({ where: { userId: support.user.id } });
    expect((await queue(buy, support.token)).status).toBe(403);
    expect((await queue({ action: 'visibility', accessKey: lookup.accessKey, shared: false, confirmed: true })).status).toBe(200);
    expect((await queue(lookup, support.token)).status).toBe(403);
    expect((await queue(buy)).status).toBe(403);
    const accessKey = (await connection()).accessKey;
    expect((await queue({ ...lookup, accessKey }, support.token)).status).toBe(403);
    expect((await queue({ ...lookup, accessKey })).status).toBe(200);
    expect((await queue({ ...buy, accessKey }, (await colleague('SUPERVISOR')).token)).status).toBe(403);
  });

  it('transfers only the remembered business and shares enrolment progress without sharing credentials or practice', async () => {
    const { enrol, place } = await directory();
    await connect();
    const admin = await colleague('ADMIN');
    const support = await colleague('CUSTOMER_SUPPORT');
    const other = await colleague('SUPERADMIN');
    const action = { action: 'activate', shared: true, confirmed: true };
    expect((await queue(action, admin.token, device)).status).toBe(403);
    expect((await queue(action)).status).toBe(409);
    const start = await promote();
    const accessKey = start.access.accessKey;
    expect(start.access).toMatchObject({ owner: true, shared: true, canEnrol: true });
    expect(start.view.rows).toHaveLength(1);
    const snapshot = await connection();
    expect(JSON.stringify(snapshot)).not.toMatch(/fictional-|Practice Studio|NEW-2|Current payer|7654321/);
    expect((await status()).error).toMatch(/Admissions now/);
    for (const role of ['SUPERVISOR', 'PARENT', 'TUTOR', 'STUDENT'] as const) {
      const account = await colleague(role);
      expect((await queue(undefined, account.token)).status).toBe(403);
    }
    const staff = await (await queue(undefined, support.token)).json();
    expect(staff.access).toMatchObject({ shared: true, owner: false, canEnrol: false });
    expect(staff.view.rows[0].number).toBe('NEW-2');
    expect(JSON.stringify(staff)).not.toMatch(/fictional-|Practice Studio|7654321|99123|OLD-1|Earlier payer/);
    for (const attempt of ['sync', 'visibility', 'lookup', 'practice', 'disconnect']) {
      expect((await queue({ action: attempt, accessKey, shared: false, confirmed: true }, admin.token)).status).toBe(403);
    }
    const row = staff.view.rows[0];
    const cmd = { action: 'cms', command: enrol, caseKey: row.caseKey, version: null, accessKey };
    expect((await queue(cmd, support.token)).status).toBe(403);
    await prisma.supportPaymentDuty.create({ data: { userId: support.user.id, grantedById: owner.id } });
    const activated = await queue(cmd, support.token);
    expect(activated.status).toBe(200);
    const next = await (await queue(undefined, admin.token)).json();
    const draft = next.view.rows[0].enrolment;
    expect(draft.seats).toHaveLength(2);
    expect((await queue(cmd, admin.token)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    await prisma.supportPaymentDuty.delete({ where: { userId: support.user.id } });
    expect((await queue(cmd, support.token)).status).toBe(403);
    expect((await queue({ ...cmd, command: place, version: draft.version }, support.token)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await queue({ action: 'visibility', shared: false, accessKey, confirmed: true })).status).toBe(200);
    for (const person of [support, admin, other]) {
      expect((await queue(undefined, person.token)).status).toBe(403);
      expect((await queue(cmd, person.token)).status).toBe(403);
    }
    const privateView = await (await queue()).json();
    expect(privateView.access.shared).toBe(false);
    expect(privateView.view.rows[0].enrolment.seats[0].classId).toBe(place.classId);
    expect((await queue({ action: 'visibility', shared: true, accessKey: privateView.access.accessKey, confirmed: true })).status).toBe(200);
    expect((await queue(cmd, admin.token)).status).toBe(403);
    const shared = await (await queue(undefined, admin.token)).json();
    expect(shared.view.rows[0].enrolment).toEqual(privateView.view.rows[0].enrolment);
    expect((await queue({ action: 'disconnect', accessKey: shared.access.accessKey, confirmed: true })).status).toBe(200);
    expect(await connection()).toBeNull();
    expect((await queue(undefined, admin.token)).status).toBe(403);
    expect(await prisma.programEnrollment.count({ where: { programId: enrol.programId } })).toBe(2);
  });

  it('checks in the background once per interval, persists the last good queue and prevents stale writes', async () => {
    await connect();
    const start = await promote();
    const calls = stub.mock.calls.length;
    await pollInvoices();
    expect(stub).toHaveBeenCalledTimes(calls);
    advance(185000);
    const extra = { ...paid, invoice_id: '450056', invoice_number: 'NEW-3' };
    returns({ code: 0, invoices: [previous, paid, extra] });
    await Promise.allSettled([pollInvoices(), pollInvoices()]);
    expect(stub).toHaveBeenCalledTimes(calls + 1);
    const current = await (await queue()).json();
    expect(current.view.rows).toHaveLength(2);
    expect(current.view.rows[0].caseKey).toBe(start.view.rows[0].caseKey);
    const stale = await connection();
    expect((await queue({ action: 'visibility', accessKey: current.access.accessKey, shared: false, confirmed: true })).status).toBe(200);
    await expect(refreshConnection(stale)).rejects.toThrow();
    advance(185000);
    returns({}, 503);
    await expect(pollInvoices()).rejects.toThrow();
    const retained = await (await queue()).json();
    expect(retained.failure).toBe('retry');
    expect(retained.view.rows).toHaveLength(2);
    advance(610000); returns(pages(false));
    await pollInvoices();
    expect((await (await queue()).json()).view.rows).toHaveLength(0);
    expect((await connection()).failure).toBeNull();
    const finalCount = stub.mock.calls.length;
    advance(185000);
    vi.stubEnv('COOLIFY_BRANCH', 'main');
    expect((await queue()).status).toBe(404);
    await pollInvoices();
    vi.stubEnv('COOLIFY_BRANCH', 'develop');
    await prisma.user.update({ where: { id: owner.id }, data: { tokenVersion: { increment: 1 } } });
    await pollInvoices();
    expect(stub).toHaveBeenCalledTimes(finalCount);
    expect((await queue(undefined, (await colleague('ADMIN')).token)).status).toBe(403);
  });

  it('retains prior enrolments on transfer, rejects a different organisation and keeps private samples off the team list', async () => {
    const { enrol } = await directory();
    const [old, fresh] = await paidRows();
    await edit(fresh.caseKey, 'New parent', 0, { action: 'link' });
    expect((await cms(old.caseKey, enrol)).status).toBe(200);
    const before = await stored();
    returns(grant);
    returns({ code: 0, organization: { ...profile.organization, organization_id: '100001' } });
    expect((await queue({ action: 'activate', shared: true, confirmed: true }, login, device)).status).toBe(422);
    expect((await stored()).sealed).toBe(before.sealed);
    expect(await connection()).toBeNull();
    const view = await promote(false);
    expect(view.view.rows.find(r => r.number === 'OLD-1').enrolment.seats).toHaveLength(2);
    const admin = await colleague('ADMIN');
    expect((await queue(undefined, admin.token)).status).toBe(403);
    expect(view.view.rows.find(r => r.number === 'NEW-2').records).toHaveLength(1);
    expect((await queue({ action: 'visibility', shared: true, accessKey: view.access.accessKey, confirmed: true })).status).toBe(200);
    const shared = await (await queue(undefined, admin.token)).json();
    expect(shared.view.rows.every(row => !row.records.length)).toBe(true);
    const requests = stub.mock.calls.length;
    advance(3600000); returns(grant);
    returns({ code: 0, organization: { ...profile.organization, organization_id: '100001' } });
    await expect(pollInvoices()).rejects.toThrow();
    expect(stub).toHaveBeenCalledTimes(requests + 2);
    expect((await connection()).failure).toBe('reconnect');
  });

  const placementList = (queue: string, token = login) => {
    const req = request(undefined, token);
    req.nextUrl.searchParams.set('queue', queue);
    return placementGet(req);
  };
  async function placementCase() {
    const { enrol, group, familyId, seats } = await directory();
    const [old] = await paidRows();
    expect((await cms(old.caseKey, enrol)).status).toBe(200);
    const [first, second] = await Promise.all(seats.map(({ studentId }) =>
      prisma.programEnrollment.findFirstOrThrow({ where: { programId: group.programId, studentId } })));
    const support = (await colleague('CUSTOMER_SUPPORT')).token;
    const act = (payload: object, token = support, id = first.id) =>
      placementPost(request({ familyId, enrollmentId: id, ...payload }, token));
    const preview = async (token = support, id = first.id): Promise<PlacementPreview> =>
      (await (await act({ action: 'inspect' }, token, id)).json()).preview;
    const select = (p: PlacementPreview, id: string) => ({
      action: p.current ? 'transfer' : 'place', classId: id, recipients: p.recipients, version: p.version,
      targetVersion: p.choices.find(c => c.id === id)?.targetVersion,
    });
    const another = (batch: number, courseId = group.courseId) => prisma.class.create({ data: {
      name: 'Other ' + counter, programId: group.programId, courseId, batch, slot: 'Noon',
      capacity: 1, students: [], schedule: 'Thursday', programLevel: 'Basic',
    } });
    return { group, first, second, support, preview, act, select, another };
  }

  it('protects the last group seat against simultaneous placements and prevents duplicate mail', async () => {
    const { first, second, support, act, group, select, preview } = await placementCase();
    expect(first.requestedCourseId).toBe(group.courseId);
    expect((await placementList('waiting', (await colleague('SUPERVISOR')).token)).status).toBe(403);
    const waiting = await (await placementList('waiting', support)).json();
    expect(waiting.rows).toContainEqual(expect.objectContaining({ id: first.id }));
    expect(JSON.stringify(waiting)).not.toMatch(/@|phone|priceAmount|invoice/i);
    expect((await act({ action: 'inspect', familyId: 'someone-else' })).status).toBe(409);
    const a = select(await preview(), group.id);
    const b = select(await preview(support, second.id), group.id);
    expect((await act({ ...a, recipients: [] })).status).toBe(409);
    expect((await act({ ...a, targetVersion: 'expired' })).status).toBe(409);
    const results = await Promise.all([act(a), act(b, support, second.id)]);
    expect(results.map(r => r.status).sort()).toEqual([200,409]);
    expect(await prisma.programEnrollment.count({ where: { classId: group.id } })).toBe(1);
    expect((await prisma.class.findUniqueOrThrow({ where: { id: group.id } })).students).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps the original completed date when an active learner moves between classes', async () => {
    const { group, second, support, act, select, preview, another } = await placementCase();
    await prisma.class.update({ where: { id: group.id }, data: { capacity: 3 } });
    const next = await another(1);
    const start = await preview();
    expect(start.requestedCourse).toContain('Code course');
    expect((await act(select(start, group.id))).status).toBe(200);
    expect((await act(select(await preview(support, second.id), group.id), support, second.id)).status).toBe(200);
    const original = (await status()).view.rows[0].placement.completedAt;
    expect(original).toBeTruthy();
    advance(5000);
    expect((await act({ ...select(await preview(), next.id), reason: 'New time', parentAgreed: true })).status).toBe(200);
    const moved = (await status()).view.rows[0].placement;
    expect(moved.completedAt).toBe(original);
    expect(moved.learners[0].group).toBe(next.name);
  });

  it('moves with parent agreement and a reason, replaces the assignment, and retries only failed mail once', async () => {
    const { first, group, act, select, preview, another } = await placementCase();
    const next = await another(1);
    expect((await act(select(await preview(), group.id))).status).toBe(200);
    await prisma.student.update({ where: { id: first.studentId }, data: { email: 'learner@example.invalid' } });
    const before = await prisma.enrollmentPaymentRecord.findMany({ where: { enrollmentId: first.id } });
    const move = { ...select(await preview(), next.id), parentAgreed: true, reason: 'Parent prefers Thursday' };
    expect((await act({ ...move, reason: '  ' })).status).toBe(409);
    expect((await act({ ...move, parentAgreed: false })).status).toBe(409);
    const raw = await updateEnrollment(new NextRequest(origin + '/api/enrollments/' + first.id, {
      method: 'PUT', headers: request().headers, body: JSON.stringify({ classId: next.id, status: 'ASSIGNED' }),
    }), { params: Promise.resolve({ id: first.id }) });
    expect(raw.status).toBe(400);
    advance(2000);
    send.mockResolvedValueOnce([{ success: false, error: 'Offline' }]);
    expect((await act(move)).status).toBe(200);
    expect((await act(move)).status).toBe(409);
    const classes = await prisma.class.findMany({ where: { programId: group.programId } });
    expect(classes.find(c => c.id === group.id)?.students).toEqual(['hidden-roster-id']);
    expect(classes.find(c => c.id === next.id)?.students).toEqual([first.studentId]);
    expect(await prisma.enrollmentPaymentRecord.findMany({ where: { enrollmentId: first.id } })).toEqual(before);
    expect(send.mock.calls[1][0].template?.subject).toContain('Updated class details');
    expect(send.mock.calls[1][0].template?.body).toContain('replace the previous class assignment');
    expect(send).toHaveBeenCalledTimes(3);
    const failed = await preview();
    expect(failed.mail).toHaveLength(2);
    expect((await (await placementList('email')).json()).rows).toContainEqual(expect.objectContaining({ id: first.id }));
    const retry = { action: 'retry', logId: failed.mail.find(m => m.retry)?.id, version: failed.version };
    advance(1000);
    expect((await act(retry)).status).toBe(200);
    expect((await act(retry)).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(4);
    expect(send.mock.calls[3][0].recipients.map(r => r.email)).toEqual(['guardian@example.invalid']);
    expect(send.mock.calls[3][0].template?.subject).toContain('Updated class details');
    expect((await (await placementList('email')).json()).rows).not.toContainEqual(expect.objectContaining({ id: first.id }));
  });

  it('routes course and batch exceptions to Admin and preserves the original sibling purchase', async () => {
    const { group, act, select, preview, support, first, another } = await placementCase();
    const admin = (await colleague('ADMIN')).token;
    const course = await prisma.course.create({ data: { name: 'Other course ' + counter,
      programLevels: ['Basic'], emailTemplate: { create: { subject: 'New', body: 'Course' } } } });
    const other = await another(2, course.id);
    expect((await act(select(await preview(), group.id))).status).toBe(200);
    const original = await prisma.enrollmentPaymentRecord.findMany({ where: { enrollmentId: first.id } });
    const move = { ...select(await preview(), other.id), parentAgreed: true, reason: 'New batch and course', confirmRate: 60000 };
    expect((await act(move)).status).toBe(409);
    expect((await act({ ...move, action: 'refer' })).status).toBe(200);
    expect((await placementList('review', support)).status).toBe(403);
    expect((await (await placementList('review', admin)).json()).rows).toContainEqual(expect.objectContaining({ id: first.id }));
    expect((await act({ ...move, action: 'resolve' })).status).toBe(403);
    const p = await preview(admin);
    expect(p.review?.classId).toBe(other.id);
    const approve = { ...move, ...select(p, other.id) };
    expect((await act({ ...approve, confirmRate: 0 }, admin)).status).toBe(409);
    await prisma.pricingConfig.update({ where: { priceType: 'FULL_PRICE' }, data: { amount: 61000 } });
    expect((await act(approve, admin)).status).toBe(409);
    expect((await preview(admin)).choices.find(c => c.id === other.id)?.block).toContain('Separate fee review');
    expect(send).toHaveBeenCalledTimes(1);
    await prisma.pricingConfig.update({ where: { priceType: 'FULL_PRICE' }, data: { amount: 60000 } });
    advance(1000);
    expect((await act(approve, admin)).status).toBe(200);
    const record = await prisma.programEnrollment.findUniqueOrThrow({ where: { id: first.id }, include: { placementReview: true } });
    expect(record).toMatchObject({ originalBatchNumber: 1, batchNumber: 2, requestedCourseId: course.id, classId: other.id, placementReview: null });
    expect(await prisma.enrollmentPaymentRecord.findMany({ where: { enrollmentId: first.id } })).toEqual(original);
    const paid = (await status()).view.rows[0];
    expect(paid.placement.learners[0].group).toContain('Batch 2');
    expect(invoiceTab(paid, Date.now())).toBe('progress');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('uses the private directory only for a paid case and returns the minimum matching details', async () => {
    const fixture = await directory();
    const search = { kind: 'search', query: 'Jane Valid' + counter };
    expect((await cms('invalid', search)).status).toBe(410);
    const [old] = await paidRows();
    expect((await cms('invalid', search)).status).toBe(409);
    expect((await cms(old.caseKey, { kind: 'search', query: 'ab' })).status).toBe(409);
    const sealed = (await stored()).sealed;
    for (const query of [search.query, 'private' + counter + '@example.invalid', '0801 123 3445', 'Ayo Family']) {
      const response = await cms(old.caseKey, { kind: 'search', query });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toContain('private, no-store');
      const result = await response.json();
      expect(result.directory.matches).toContainEqual(expect.objectContaining({ id: fixture.familyId, ending: '3445' }));
      expect(JSON.stringify(result)).not.toMatch(/2348011233445|@example.invalid|hidden-roster-id|meetLink/);
    }
    const open = { kind: 'open', familyId: fixture.familyId };
    const detail = await (await cms(old.caseKey, open)).json();
    expect(detail.directory.family.students).toHaveLength(2);
    expect(JSON.stringify(detail)).not.toMatch(/2348011233445|@example.invalid|hidden-roster-id|meetLink/);
    expect((await stored()).sealed).toBe(sealed);
    expect(JSON.stringify(await status())).not.toContain('Household');
    const another = await prisma.user.create({ data: { email: 'unrelated@example.invalid', password: 'unused',
      firstName: 'Other', lastName: 'Officer', role: 'SUPERADMIN' } });
    const requestBody = { action: 'cms', caseKey: old.caseKey, command: open, version: null };
    const denied = await POST(request(requestBody, generateToken(another)));
    expect(denied.status).toBe(410);
    expect(await denied.text()).not.toMatch(/Household|Current payer|Valid|OLD-1/);
    expect((await POST(request(requestBody, login, ''))).status).toBe(410);
    expect((await stored()).sealed).toBe(sealed);
  });

  it('confirms a shared waitlist, places once, logs class email and resumes without exposing private payment details', async () => {
    const { enrol, place, seats, group, familyId } = await directory();
    const [old] = await paidRows();
    await prisma.programEnrollment.create({ data: { studentId: seats[0].studentId, programId: group.programId, status: 'WAITLIST' } });
    expect((await cms(old.caseKey, { ...enrol, staging: undefined })).status).toBe(409);
    const first = await (await cms(old.caseKey, enrol)).json();
    expect(first.directory.family.options.find(o => o.programId === group.programId).waitlisted.sort()).toEqual(seats.map(s => s.studentId).sort());
    const draft = first.view.rows[0].enrolment;
    expect(send).not.toHaveBeenCalled();
    const shared = await prisma.programEnrollment.findMany({ where: { programId: group.programId }, include: { paymentRecords: true } });
    expect(shared).toHaveLength(2);
    for (const e of shared) {
      expect(e).toMatchObject({ paymentStatus: 'CONFIRMED', status: 'WAITLIST', priceAmount: 60000 });
      expect(e.paymentRecords).toMatchObject([{ amountConfirmed: 60000, crmSyncStatus: 'SKIPPED' }]);
    }
    const payments = await prisma.admissionPayment.findMany({ where: { purchase: { familyId } }, include: { allocations: true } });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ amountConfirmed: 120000, amountLocked: true, purchaseId: first.view.rows[0].placement.purchaseId });
    expect(payments[0].allocations).toHaveLength(2);
    expect(JSON.stringify(payments)).not.toMatch(/OLD-1|Earlier payer|NEW-2|Current payer/);
    expect(JSON.stringify(shared)).not.toMatch(/OLD-1|Earlier payer|NEW-2|Current payer/);
    const placed = await (await cms(old.caseKey, place, draft.version)).json();
    expect(placed.directory.family.students.find(s => s.id === place.studentId).emailStatus).toBe('Class email sent.');
    expect((await cms(old.caseKey, place, draft.version)).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/OLD-1|Earlier payer|NEW-2|Current payer/);
    const log = await prisma.emailLog.findFirstOrThrow({ where: { classId: group.id } });
    expect(log).toMatchObject({ eventType: 'CLASS_ASSIGNMENT', status: 'SENT', enrollmentId: draft.seats[0].enrollmentId,
      triggeredById: owner.id, recipientEmail: 'guardian@example.invalid' });
    const view = await admissions(new NextRequest(origin + '/api/portal/admissions?family=' + familyId, { headers: request().headers }));
    const household = (await view.json()).family;
    expect(household.students.find(s => s.id === place.studentId).enrollments[0]).toMatchObject({ status: 'ASSIGNED', class: { name: group.name } });
    const version = placed.view.rows[0].enrolment.version;
    expect((await cms(old.caseKey, { kind: 'clear' }, draft.version)).status).toBe(409);
    expect((await cms(old.caseKey, { ...place, studentId: seats[1].studentId }, version)).status).toBe(409);
    const record = await stored();
    expect(JSON.stringify(record)).not.toContain(familyId);
    const saved = openTrial({ userId: owner.id, tokenVersion: owner.tokenVersion }, device.split('=')[1], record.sealed);
    expect(JSON.stringify(saved)).not.toMatch(/Jane|Valid|Ayo|Family|3445|OLD-1|Monday|Earlier payer/);
    expect(saved.practice[0].enrolment.seats[0].classId).toBe(group.id);
    const [resumed] = await signBackIn();
    expect(resumed.enrolment).toEqual(placed.view.rows[0].enrolment);
    expect((await cms(resumed.caseKey, { kind: 'open', familyId }, version)).status).toBe(200);
    expect((await cms(resumed.caseKey, { ...place, classId: null }, version)).status).toBe(409);
    expect((await cms(resumed.caseKey, { kind: 'clear' }, version)).status).toBe(409);
    expect((await post({ action: 'disconnect' })).status).toBe(200);
    expect(await stored()).toBeNull();
    expect((await prisma.class.findUniqueOrThrow({ where: { id: group.id } })).students).toEqual(['hidden-roster-id', place.studentId]);
    expect(send).toHaveBeenCalledTimes(1);
    device = '';
    const [again] = await paidRows();
    const rejection = await cms(again.caseKey, enrol);
    expect(rejection.status).toBe(409);
    expect((await rejection.json()).error).toMatch(/Already used/);
  });

  it('blocks a changed recipient and missing template, then retains the seat when delivery fails', async () => {
    const { enrol, place, group, guardianId } = await directory();
    const [old] = await paidRows();
    const started = await (await cms(old.caseKey, enrol)).json();
    const { version } = started.view.rows[0].enrolment;
    await prisma.parentGuardian.update({ where: { id: guardianId }, data: { email: 'changed@example.invalid' } });
    expect((await cms(old.caseKey, place, version)).status).toBe(409);
    const updated = { ...place, recipients: ['Guardian · changed@example.invalid'] };
    await prisma.courseEmailTemplate.update({ where: { courseId: group.courseId }, data: { isActive: false } });
    expect((await cms(old.caseKey, updated, version)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    await prisma.courseEmailTemplate.update({ where: { courseId: group.courseId }, data: { isActive: true } });
    send.mockResolvedValueOnce([{ success: false, error: 'Provider unavailable' }]);
    const result = await (await cms(old.caseKey, updated, version)).json();
    expect(result.directory.family.students.find(s => s.id === place.studentId).emailStatus).toMatch(/failed/);
    expect((await prisma.emailLog.findFirstOrThrow({ where: { classId: group.id } })).status).toBe('FAILED');
    expect((await prisma.class.findUniqueOrThrow({ where: { id: group.id } })).students).toContain(place.studentId);
    expect((await cms(old.caseKey, updated, version)).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rolls back payment, roster and email if the remembered checkpoint conflicts', async () => {
    const { enrol, place } = await directory();
    const [old] = await paidRows();
    const snapshot = await sharedSnapshot();
    const save = async () => { throw new Error('conflict'); };
    await expect(cmsAdmissions([structuredClone(old)], { caseKey: old.caseKey, version: null, command: enrol }, owner.id, save)).rejects.toThrow('conflict');
    expect(await sharedSnapshot()).toEqual(snapshot);
    const started = await (await cms(old.caseKey, enrol)).json();
    const { version } = started.view.rows[0].enrolment;
    const waitlisted = await sharedSnapshot();
    await expect(cmsAdmissions(started.view.rows, { caseKey: old.caseKey, version, command: place }, owner.id, save)).rejects.toThrow('conflict');
    expect(await sharedSnapshot()).toEqual(waitlisted);
    expect(send).not.toHaveBeenCalled();
  });

  it('follows the final sibling placement, email changes and external reassignments without opening an invoice', async () => {
    const { enrol, place, group, seats } = await directory();
    await prisma.class.update({ where: { id: group.id }, data: { capacity: 3 } });
    const [old] = await paidRows();
    const start = (await (await cms(old.caseKey, enrol)).json()).view.rows[0];
    expect(invoiceTab(start, Date.now())).toBe('progress');
    const first = (await (await cms(old.caseKey, place, start.enrolment.version)).json()).view.rows[0];
    expect(first.placement.completedAt).toBeUndefined();
    const [a, b] = first.enrolment.seats.map(s => s.enrollmentId);
    const second = (await (await cms(old.caseKey, { ...place, studentId: seats[1].studentId }, first.enrolment.version)).json()).view.rows[0];
    expect(invoiceTab(second, Date.now())).toBe('completed');
    expect(JSON.stringify(second.placement)).not.toMatch(/@example.invalid|hidden-roster-id|meetLink|234801/);
    const saved = (await stored()).sealed;
    const latest = async () => (await status()).view.rows[0];
    const daysAgo = (days: number) => new Date(Date.now() - days * 86400000);
    const last = daysAgo(29);
    await prisma.accessEvent.updateMany({ where: { action: 'place', targetId: a }, data: { createdAt: daysAgo(45) } });
    await prisma.accessEvent.updateMany({ where: { action: 'place', targetId: b }, data: { createdAt: last } });
    await prisma.emailLog.updateMany({ where: { enrollmentId: b }, data: { status: 'BOUNCED' } });
    const current = await latest();
    expect(current.placement.completedAt).toBe(last.toISOString());
    expect(current.placement.learners[1].emailIssue).toBe(true);
    expect(invoiceTab(current, Date.now())).toBe('completed');
    await prisma.accessEvent.updateMany({ where: { action: 'place', targetId: b }, data: { createdAt: daysAgo(31) } });
    await prisma.emailLog.updateMany({ where: { enrollmentId: b }, data: { status: 'DELIVERED' } });
    await prisma.programEnrollment.update({ where: { id: a }, data: { status: 'COMPLETED' } });
    expect(invoiceTab(await latest(), Date.now())).toBe('all');
    const change = (data: object) => updateEnrollment(new NextRequest(origin + '/api/enrollments/' + b, {
      method: 'PUT', headers: request().headers, body: JSON.stringify(data),
    }), { params: Promise.resolve({ id: b }) });
    expect((await change({ paymentStatus: 'PENDING' })).status).toBe(400);
    expect((await change({ priceType: 'FULL_PRICE', priceAmount: 1 })).status).toBe(400);
    expect((await change({ status: 'WAITLIST', classId: null })).status).toBe(200);
    expect(invoiceTab(await latest(), Date.now())).toBe('progress');
    expect(send).toHaveBeenCalledTimes(2);
    expect((await change({ status: 'ASSIGNED', classId: group.id })).status).toBe(200);
    expect(invoiceTab(await latest(), Date.now())).toBe('completed');
    expect((await change({ status: 'ASSIGNED', classId: group.id })).status).toBe(200);
    expect(await prisma.accessEvent.count({ where: { targetId: b, action: 'place' } })).toBe(2);
    expect((await stored()).sealed).toBe(saved);
    expect(invoiceTab((await signBackIn())[0], Date.now())).toBe('completed');
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('keeps earlier simulations inert until staff explicitly enrol, and honours a placement made outside Zoho', async () => {
    const { enrol, place, familyId, guardianId, group } = await directory();
    const [row] = await paidRows(60000);
    const { programId, batch, seats } = enrol;
    row.enrolment = { familyId, guardianId, programId, batch, version: 'legacy', savedAt: new Date().toISOString(),
      seats: [{ ...seats[0], classId: group.id }] };
    const run = (command: any) => cmsAdmissions([row], { caseKey: row.caseKey, version: row.enrolment.version, command }, owner.id);
    const open = { kind: 'open', familyId };
    await run(open);
    await expect(run(place)).rejects.toThrow(/waitlisted/);
    expect(await prisma.programEnrollment.count({ where: { programId } })).toBe(0);
    await run({ ...enrol, seats: [seats[0]] });
    const id = row.enrolment.seats[0].enrollmentId;
    expect(row.enrolment.seats[0].classId).toBeNull();
    await prisma.programEnrollment.update({ where: { id }, data: { status: 'ASSIGNED', classId: group.id } });
    expect((await run(open)).changed).toBe(true);
    expect(row.enrolment.seats[0].classId).toBe(group.id);
    await expect(run(place)).rejects.toThrow(/waitlisted/);
    expect(send).not.toHaveBeenCalled();
  });

  it('shows the eligible guardians and student, excluding unreviewed contacts and other siblings', async () => {
    const { enrol, place, familyId, seats } = await directory();
    await prisma.parentGuardian.createMany({ data: [
      { familyId, firstName: 'Second', lastName: 'Guardian', email: 'guardian2@example.invalid' },
      { familyId, firstName: 'Excluded', lastName: 'Guardian', email: 'excluded@example.invalid', needsReview: true },
    ] });
    await prisma.student.update({ where: { id: place.studentId }, data: { email: 'student@example.invalid' } });
    await prisma.student.update({ where: { id: seats[1].studentId }, data: { email: 'sibling@example.invalid' } });
    const [old] = await paidRows(60000);
    const started = await (await cms(old.caseKey, { ...enrol, seats: [seats[0]] })).json();
    const recipients = started.directory.family.students.find(s => s.id === place.studentId).recipients;
    expect(recipients.sort()).toEqual(['Guardian · guardian2@example.invalid', 'Guardian · guardian@example.invalid', 'Student · student@example.invalid']);
    const response = await cms(old.caseKey, { ...place, recipients }, started.view.rows[0].enrolment.version);
    expect(response.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.flatMap(([m]) => m.recipients.map(r => r.email)).sort())
      .toEqual(['guardian2@example.invalid', 'guardian@example.invalid', 'student@example.invalid']);
  });

  it('checks sibling discounts, rejects stale or forged prices and records a new purchase for a later batch', async () => {
    const { familyId, enrol, group } = await directory();
    const [first, later] = await paidRows(108000);
    const early = { priceType: 'EARLY_BIRD', amount: 54000, isActive: true };
    await prisma.pricingConfig.upsert({ where: { priceType: early.priceType }, update: early,
      create: { ...early, label: 'Early Bird', description: 'Test' } });
    const seats = enrol.seats.map(s => ({ ...s, priceType: early.priceType, priceAmount: early.amount }));
    const discount = { ...enrol, seats };
    const before = await sharedSnapshot();
    for (const attempt of [enrol, { ...discount, seats: [{ ...seats[0], priceAmount: 108000 }] },
      { ...discount, seats: [{ ...seats[0], priceType: 'FAKE' }, seats[1]] }]) {
      expect((await cms(first.caseKey, attempt)).status).toBe(409);
    }
    const save = () => cms(first.caseKey, discount);
    await prisma.pricingConfig.update({ where: { priceType: early.priceType }, data: { amount: 52500 } });
    expect((await save()).status).toBe(409);
    await prisma.pricingConfig.update({ where: { priceType: early.priceType }, data: { amount: 54000 } });
    await expect(cmsAdmissions([{ ...first, currency: 'CAD' }], { caseKey: first.caseKey, version: null,
      command: discount }, owner.id)).rejects.toThrow(/whole-naira/);
    expect(await sharedSnapshot()).toEqual(before);
    expect((await save()).status).toBe(200);
    expect((await save()).status).toBe(409);
    expect((await cms(later.caseKey, discount)).status).toBe(409);
    await prisma.programBatchSchedule.updateMany({ where: { programId: group.programId, batchNumber: 2 }, data: { startDate: new Date() } });
    await prisma.class.create({ data: { programId: group.programId, batch: 2, courseId: group.courseId, name: 'Next batch',
      slot: 'Noon', capacity: 3, students: [], schedule: 'Monday', programLevel: 'Basic' } });
    expect((await cms(later.caseKey, { ...discount, batch: 2 })).status).toBe(200);
    const payments = await prisma.admissionPayment.findMany({ where: { purchase: { familyId } }, include: { allocations: true } });
    expect(new Set(payments.map(p => p.purchaseId)).size).toBe(2);
    for (const payment of payments) {
      expect(payment.amountConfirmed).toBe(108000);
      expect(payment.allocations.map(a => a.amountConfirmed)).toEqual([54000, 54000]);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('respects staff claims and rolls back the whole sibling selection when a case is busy', async () => {
    const { enrol, seats, group } = await directory();
    const [old] = await paidRows();
    const officer = await prisma.user.create({ data: { email: 'officer@example.invalid', firstName: 'A',
      lastName: 'User', role: 'ADMIN', password: 'unused' } });
    await prisma.programEnrollment.create({ data: { programId: group.programId, studentId: seats[1].studentId,
      status: 'WAITLIST', claimedById: officer.id } });
    const before = await sharedSnapshot();
    const response = await cms(old.caseKey, enrol);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/Another officer/);
    expect(await sharedSnapshot()).toEqual(before);
    expect(send).not.toHaveBeenCalled();
  });

  it('ranks reversed names, optional contacts and previous customers without exporting identifiers or assigning anyone', async () => {
    const { familyId, enrol } = await directory();
    await connect();
    const { view } = await status();
    const one = { ...previous, customer_id: '76543567231654821', customer_name: 'Valid' + counter + ' Jane' };
    const two = { ...paid, customer_id: one.customer_id, customer_name: 'Alternate name',
      customer_email: 'private' + counter + '@example.invalid', customer_phone: '08011233445' };
    returns({ code: 0, invoices: [one, two] });
    const result = await (await post({ action: 'lookup', started: view.started, number: previous.invoice_number })).json();
    const [a, b] = result.view.rows;
    expect(JSON.stringify(result)).not.toMatch(/76543567231654821|08011233445|@example.invalid/);
    const before = await sharedSnapshot();
    const suggestions = await (await cms(a.caseKey, { kind: 'suggest', keys: [a.caseKey, b.caseKey] })).json();
    expect(suggestions.directory.suggestions[a.caseKey].families[0]).toMatchObject({ id: familyId, reason: 'Same name' });
    expect(suggestions.directory.suggestions[b.caseKey].families[0]).toMatchObject({ id: familyId, reason: 'Same email' });
    expect(await sharedSnapshot()).toEqual(before);
    expect((await cms(a.caseKey, enrol)).status).toBe(200);
    const again = await (await cms(b.caseKey, { kind: 'suggest', keys: [b.caseKey] })).json();
    expect(again.directory.suggestions[b.caseKey].families[0]).toMatchObject({ id: familyId,
      reason: 'Previous enrolment for this Zoho customer' });
    expect(send).not.toHaveBeenCalled();
  });

  it('creates a family with siblings once, validates contacts and rolls back invalid courses', async () => {
    const { group, guardianId } = await directory();
    const [a, b] = await paidRows();
    const guardian = { firstName: 'New', lastName: 'House', phone: '08034567812', phoneCountryCode: 'NG', email: 'new@example.invalid',
      whatsapp: { sameAsPhone: true, number: '', countryCode: 'NG', consentFor: null } };
    const children = ['One', 'Two'].map((firstName, i) => ({ firstName, lastName: 'House', courseId: group.courseId, priceType: 'FULL_PRICE', priceAmount: 60000,
      dateOfBirth: i === 0 ? '2016-02-29' : '' }));
    const create = { kind: 'intake', guardian, children, confirmed: true, staging: true, programId: group.programId, batch: 1 };
    const before = await sharedSnapshot();
    for (const invalid of [{ confirmed: false }, { guardian: { ...guardian, phone: '' } },
      ...['2015-02-29', '2999-01-01', '01/12/2016', 123].map(dateOfBirth =>
        ({ children: [children[0], { ...children[1], dateOfBirth }] })),
      { guardian: { ...guardian, email: 'private' + counter + '@example.invalid' } },
      { children: [children[0], children[0]] }, { children: [children[0], { ...children[1], courseId: 'missing' }] },
      { children: [{ ...children[0], existingStudentId: guardianId }] }]) {
      expect((await cms(a.caseKey, { ...create, ...invalid })).status).toBe(409);
    }
    expect(await sharedSnapshot()).toEqual(before);
    const response = await cms(a.caseKey, create);
    expect(response.status).toBe(200);
    const draft = (await response.json()).view.rows[0].enrolment;
    expect(draft.seats).toHaveLength(2);
    expect(await prisma.student.findMany({ where: { familyId: draft.familyId }, orderBy: { firstName: 'asc' },
      select: { dateOfBirth: true } })).toEqual([{ dateOfBirth: new Date('2016-02-29') }, { dateOfBirth: null }]);
    expect(JSON.stringify(draft)).not.toContain('2016-02-29');
    const primary = await prisma.parentGuardian.findUniqueOrThrow({ where: { id: draft.guardianId }, include: { whatsapp: true } });
    expect(primary).toMatchObject({ phoneNormalized: '2348034567812', whatsapp: { sameAsPhone: true, consentedAt: null } });
    expect((await cms(b.caseKey, create)).status).toBe(409);
    expect((await signBackIn())[0].enrolment).toEqual(draft);
    expect(await prisma.enrollmentPaymentRecord.count({ where: { familyId: draft.familyId } })).toBe(2);
    expect(send).not.toHaveBeenCalled();
  });

  it('searches WordPress with staff input only, rechecks mappings and imports into one payment history', async () => {
    vi.stubEnv('WORDPRESS_BASE_URL', 'https://wp.example.invalid');
    vi.stubEnv('WORDPRESS_CONFIRMED_REGISTRATIONS_ENDPOINT', '');
    const { group } = await directory();
    const [a, b] = await paidRows(60000);
    const mapping = await prisma.fluentFormMapping.create({ data: { formId: '912', programId: group.programId,
      formName: 'Camp form', paidTag: 'unused', optionMappings: { create: { sourceOptionText: 'Monday', batchNumber: 1 } } } });
    const registration = { sourceFormId: '912', sourceSubmissionId: '114', parentFirstName: 'Earlier', parentLastName: 'Payer',
      parentEmail: 'parent114@example.invalid', parentPhone: '08081234231', children: [
        { firstName: 'Child', lastName: 'Payer', courseName: 'Code', sourceOptionText: 'Monday', dateOfBirth: '2014-05-10T00:00:00.000Z' }],
      rawPayload: { hidden: 'do-not-expose' } };
    const source = { formId: '912', submissionId: '114' };
    const payload = { results: [registration] };
    const before = await sharedSnapshot();
    returns({ data: [{ id: 114, form_id: 912 }] }); returns(payload);
    const automatic = await (await cms(a.caseKey, { kind: 'suggest', keys: [a.caseKey] })).json();
    expect(automatic.directory.suggestions[a.caseKey].registrations).toMatchObject([{ ...source, reason: 'Same name' }]);
    expect(JSON.stringify(automatic.directory)).not.toMatch(/do-not-expose|parent114|08081234231/);
    for (const [url] of stub.mock.calls.slice(-2)) expect(String(url)).not.toMatch(/Earlier|Payer|OLD-1|search=/);
    returns(payload);
    const manual = await (await cms(a.caseKey, { kind: 'wordpress', query: '114', submission: true })).json();
    expect(manual.directory.registrations[0]).toMatchObject(source);
    expect(String(stub.mock.calls.at(-1)[0])).toContain('submissionId=114');
    returns(payload);
    const review = await (await cms(a.caseKey, { kind: 'prepare', source })).json();
    expect(review.directory.intake.options).toHaveLength(1);
    expect(JSON.stringify(review)).not.toContain('do-not-expose');
    const { revision, guardian, children } = review.directory.intake.registration;
    expect(children[0].dateOfBirth).toBe('2014-05-10');
    const cmd = { kind: 'intake', staging: true, confirmed: true, source: { ...source, revision }, guardian,
      children: [{ ...children[0], priceType: 'FULL_PRICE', priceAmount: 60000, courseId: group.courseId }], programId: group.programId, batch: 1 };
    returns({ results: [{ ...registration, parentPhone: '08081234232' }] });
    expect((await cms(a.caseKey, cmd)).status).toBe(409);
    returns(payload);
    expect((await cms(a.caseKey, { ...cmd, batch: 2 })).status).toBe(409);
    returns(payload);
    expect((await cms(a.caseKey, { ...cmd, children: [{ ...cmd.children[0], dateOfBirth: '2014-05-09' }] })).status).toBe(409);
    expect(await sharedSnapshot()).toEqual(before);
    returns(payload);
    const response = await cms(a.caseKey, cmd);
    expect(response.status).toBe(200);
    const draft = (await response.json()).view.rows[0].enrolment;
    const imported = await prisma.confirmedRegistrationImport.findFirstOrThrow({ where: { formMappingId: mapping.id },
      include: { paymentRecords: true, children: true, activityLogs: true } });
    const enrollmentId = draft.seats[0].enrollmentId;
    expect(imported).toMatchObject({ familyId: draft.familyId, crmSyncStatus: 'SKIPPED', confirmedAmount: 60000,
      children: [{ enrollmentId, courseId: group.courseId, dateOfBirth: new Date('2014-05-10') }], paymentRecords: [{ enrollmentId, source: 'FLUENT_FORM_IMPORT',
        crmSyncStatus: 'SKIPPED', amountConfirmed: 60000 }], activityLogs: [{ action: 'IMPORT_CREATED' }] });
    expect(JSON.stringify(imported)).not.toMatch(/do-not-expose|OLD-1|NEW-2/);
    const record = imported.paymentRecords[0];
    const locked = await correctImport(request({ records: [{ paymentRecordId: record.id, priceType: 'FULL_PRICE',
      amountConfirmed: 51000 }] }), { params: Promise.resolve({ id: imported.id }) });
    expect(locked.status).toBe(400);
    expect((await locked.json()).error).toMatch(/locked/);
    await expect(syncPaymentRecordToCrm(record.id)).rejects.toThrow(/disabled/);
    expect((await deleteEnrollment(request(), { params: Promise.resolve({ id: enrollmentId }) })).status).toBe(409);
    const repeat = await importRegistration(request(registration));
    expect(await repeat.json()).toMatchObject({ duplicate: true, import: { id: imported.id }, purchaseId: expect.stringMatching(/^PUR-/) });
    returns(payload);
    expect((await cms(b.caseKey, cmd)).status).toBe(409);
    expect(await prisma.enrollmentPaymentRecord.count({ where: { enrollmentId } })).toBe(1);
    expect(send).not.toHaveBeenCalled();
    await prisma.fluentFormMapping.delete({ where: { id: mapping.id } });
  });

  it('groups manual paid imports, reuses the same reference on replay and reconciles authorised corrections', async () => {
    const { group } = await directory();
    const mapping = await prisma.fluentFormMapping.create({ data: { formId: '940', programId: group.programId,
      formName: 'Manual paid', paidTag: 'unused', optionMappings: { create: { sourceOptionText: 'Monday', batchNumber: 1 } } } });
    const input = { sourceFormId: '940', sourceSubmissionId: '20', parentFirstName: 'Test', parentLastName: 'Price',
      parentPhone: '08088112233', confirmedAmount: 108000, children: ['One', 'Two'].map(firstName => ({
        firstName, lastName: 'Price', sourceOptionText: 'Monday', priceType: 'EARLY_BIRD' })) };
    const result = await importRegistration(request(input));
    const body = await result.json();
    expect(result.status, body.error).toBe(201);
    const records = body.import.paymentRecords;
    const lookup = () => prisma.admissionPayment.findUniqueOrThrow({ where: { purchaseId: body.purchaseId }, include: { allocations: true } });
    expect(await lookup()).toMatchObject({ amountConfirmed: 108000, amountLocked: false,
      allocations: [{ amountConfirmed: 54000 }, { amountConfirmed: 54000 }] });
    const before = await sharedSnapshot();
    const replay = await importRegistration(request(input));
    expect(await replay.json()).toMatchObject({ duplicate: true, purchaseId: body.purchaseId, import: { id: body.import.id } });
    expect(await sharedSnapshot()).toEqual(before);
    const adjusted = await correctImport(request({ records: records.map(r => ({
      paymentRecordId: r.id, priceType: 'FULL_PRICE', amountConfirmed: 60000,
    })), paymentProofNote: 'Admin corrected both rates' }), { params: Promise.resolve({ id: body.import.id }) });
    expect(adjusted.status).toBe(200);
    expect((await lookup()).amountConfirmed).toBe(120000);
    await prisma.fluentFormMapping.delete({ where: { id: mapping.id } });
  });

  it('keeps manual family and returning payments distinct and rejects a second payment for the same seat', async () => {
    const { familyId, guardianId, seats, group } = await directory();
    await prisma.parentGuardian.update({ where: { id: guardianId }, data: { phone: '08011233445', phoneCountryCode: 'NG' } });
    const programId = group.programId;
    await prisma.programBatchSchedule.create({ data: { programId, batchNumber: 1, startDate: new Date(), paidCrmTag: 'Test' } });
    const create = () => recordReturning(request({ familyId, familyMode: 'existing', guardian: { id: guardianId },
      programId, students: [{ key: 'one', existingStudentId: seats[0].studentId }], sendConfirmation: false,
      enrollments: [{ studentKey: 'one', batchNumber: 1, priceType: 'FULL_PRICE', amountConfirmed: 60000 }] }));
    const returning = await create();
    const result = await returning.json();
    expect(returning.status, result.error).toBe(201);
    expect((await create()).status).toBe(409);
    const second = await paidFamily(request({ programId, confirmedAmount: 60000, children: [
      { existingStudentId: seats[1].studentId, priceAmount: 60000 }] }), { params: Promise.resolve({ id: familyId }) });
    const paid = await second.json();
    expect(second.status, paid.error).toBe(201);
    expect(paid.purchaseId).not.toEqual(result.purchaseId);
    const payments = await prisma.admissionPayment.findMany({ where: { purchase: { familyId } } });
    expect(payments.map(p => p.purchaseId).sort()).toEqual([paid.purchaseId, result.purchaseId].sort());
    expect(send).not.toHaveBeenCalled();
  });

  it('requires explicit family and learner selection when a WordPress contact already exists', async () => {
    vi.stubEnv('WORDPRESS_BASE_URL', 'https://wp.example.invalid');
    const { familyId, guardianId, seats, group } = await directory();
    await prisma.parentGuardian.update({ where: { id: guardianId }, data: {
      email: 'unique@example.invalid', emailNormalized: 'unique@example.invalid', phone: '+2348032914542',
      phoneNormalized: '2348032914542', phoneCountryCode: 'NG' } });
    const mapping = await prisma.fluentFormMapping.create({ data: { formId: '847', programId: group.programId,
      formName: 'Club', paidTag: 'unused', optionMappings: { create: { sourceOptionText: 'Monday', batchNumber: 1 } } } });
    const [a] = await paidRows(60000);
    const first = await prisma.student.findUniqueOrThrow({ where: { id: seats[0].studentId } });
    const live = { results: [{ sourceFormId: '847', sourceSubmissionId: '224', parentEmail: 'unique@example.invalid',
      parentFirstName: 'Jane', parentLastName: 'Valid', parentPhone: '08032914542',
      children: [{ firstName: first.firstName, lastName: first.lastName, sourceOptionText: 'Monday' }] }] };
    const ref = { formId: '847', submissionId: '224' };
    returns(live);
    const preview = await (await cms(a.caseKey, { kind: 'prepare', source: ref })).json();
    const { revision, guardian, children, existing } = preview.directory.intake.registration;
    expect(existing.map(f => f.id)).toEqual([familyId]);
    const source = { ...ref, revision, familyId };
    const child = { ...children[0], priceType: 'FULL_PRICE', priceAmount: 60000, courseId: group.courseId, existingStudentId: first.id };
    const cmd = { kind: 'intake', confirmed: true, staging: true, source, guardian, children: [child],
      programId: group.programId, batch: 1 };
    const before = await sharedSnapshot();
    for (const change of [{ source: { ...source, familyId: '' } }, { source: { ...source, familyId: 'foreign' } },
      { children: [{ ...child, dateOfBirth: '2010-01-01' }] },
      { children: [{ ...child, existingStudentId: '' }] }, { children: [{ ...child, existingStudentId: seats[1].studentId }] }]) {
      returns(live);
      expect((await cms(a.caseKey, { ...cmd, ...change })).status).toBe(409);
    }
    expect(await sharedSnapshot()).toEqual(before);
    returns(live);
    const response = await cms(a.caseKey, cmd);
    expect(response.status).toBe(200);
    expect((await response.json()).view.rows[0].enrolment).toMatchObject({ familyId, seats: [{ studentId: first.id }] });
    expect(await prisma.student.count({ where: { familyId } })).toBe(2);
    expect(send).not.toHaveBeenCalled();
    await prisma.fluentFormMapping.delete({ where: { id: mapping.id } });
  });

  it('rechecks family, course, batch, roster and capacity when saving, including across invoices', async () => {
    const { enrol, place, seats, group, familyId, guardianId } = await directory();
    const [old, fresh] = await paidRows(60000);
    const one = { ...enrol, seats: [seats[0]] };
    for (const invalid of [{ confirmed: false }, { guardianId: 'different' }, { batch: 2 },
      { seats: [seats[0], seats[0]] }, { seats: [{ ...seats[0], studentId: 'elsewhere' }] },
      { seats: [{ ...seats[0], courseId: 'elsewhere' }] }]) {
      expect((await cms(old.caseKey, { ...one, ...invalid })).status).toBe(409);
    }
    const result = await (await cms(old.caseKey, one)).json();
    const first = result.view.rows[0].enrolment;
    expect((await cms(fresh.caseKey, one)).status).toBe(409);
    expect((await cms(old.caseKey, { ...place, classId: 'wrong' }, first.version)).status).toBe(409);
    expect((await cms(old.caseKey, place, first.version)).status).toBe(200);
    const other = await (await cms(fresh.caseKey, { ...one, seats: [seats[1]] })).json();
    const version = other.view.rows[1].enrolment.version;
    const tryPlace = async () => (await cms(fresh.caseKey, { ...place, studentId: seats[1].studentId }, version)).status;
    expect(await tryPlace()).toBe(409);
    await prisma.class.update({ where: { id: group.id }, data: { capacity: 4, isArchived: true } });
    expect(await tryPlace()).toBe(409);
    await prisma.class.update({ where: { id: group.id }, data: { isArchived: false } });
    await prisma.parentGuardian.update({ where: { id: guardianId }, data: { needsReview: true } });
    expect(await tryPlace()).toBe(409);
    await prisma.parentGuardian.update({ where: { id: guardianId }, data: { needsReview: false } });
    await prisma.programEnrollment.create({ data: { programId: group.programId, studentId: seats[1].studentId,
      status: 'ASSIGNED', classId: group.id } });
    expect(await tryPlace()).toBe(409);
    await prisma.family.update({ where: { id: familyId }, data: { isArchived: true } });
    expect((await cms(fresh.caseKey, { kind: 'open', familyId }, version)).status).toBe(409);
    const remaining = await signBackIn({ code: 0, invoices: [{ ...previous, total: 20 }, { ...paid, balance: 5 }] });
    expect(remaining).toEqual([]);
    expect((await signBackIn())[0].enrolment).toBeUndefined();
  });


  it('restores an older payment, partial sibling placements, history and independent scenarios across logins', async () => {
    const [old, fresh] = await paidRows();
    await edit(old.caseKey, 'New parent', 0, { action: 'link' });
    await edit(fresh.caseKey, 'Private plan', 0, { action: 'share' });
    await edit(old.caseKey, 'Returning parent', 0, { action: 'returning', contact: '7610', confirmed: true,
      selections: [{ child: 'Ada Okafor', course: 'Scratch 102' }, { child: 'Tobi Okafor', course: 'Python 101' }] });
    const last = await edit(old.caseKey, 'Returning parent', 1, { action: 'place', child: 'Ada Okafor', group: 'Sat · 10 am' });
    const record = await stored();
    expect(JSON.stringify(record)).not.toMatch(/Ada Okafor|Returning parent|fictional-|Earlier payer|OLD-1|NEW-2/);
    const data = openTrial({ userId: owner.id, tokenVersion: owner.tokenVersion }, device.split('=')[1], record.sealed);
    expect(data.practice).toHaveLength(2);
    expect(JSON.stringify(data)).not.toMatch(/Earlier payer|Current payer|OLD-1|NEW-2|fictional-access/);
    expect(JSON.stringify(data)).not.toContain(old.caseKey);
    expect(JSON.stringify(data.practice)).not.toMatch(/"total"|"currency"|"paymentDate"|"payer"/);
    const [resumed, second] = await signBackIn();
    expect(resumed.caseKey).not.toBe(old.caseKey);
    expect(resumed.records).toEqual(last.rows[0].records);
    expect(second.records).toEqual(last.rows[1].records);
    expect(resumed.records[0].state.seats[1].group).toBeNull();
    expect((await post({ action: 'practice', caseKey: old.caseKey, journey: 'Returning parent',
      revision: 2, command: { action: 'reset' } })).status).toBe(409);
    await edit(resumed.caseKey, 'Returning parent', 2, { action: 'place', child: 'Tobi Okafor', group: 'Sat · 1 pm' });
    await edit(resumed.caseKey, 'New parent', 1, { action: 'reset' });
    const [again] = await signBackIn();
    expect(again.records[0].state.linkShared).toBe(false);
    expect(again.records[1].state.seats.map(s => s.group)).toEqual(['Sat · 10 am', 'Sat · 1 pm']);
    expect(await prisma.admissionsRehearsal.count()).toBe(0);
  });

  it('never revives saved work once a complete scan drops or changes a payment', async () => {
    const [old, fresh] = await paidRows();
    for (const row of [old, fresh]) await edit(row.caseKey, 'New parent', 0, { action: 'link' });
    const result = await signBackIn({ code: 0, invoices: [
      { ...previous, balance: 1 }, { ...paid, customer_name: 'Different payer' },
    ] });
    expect(result).toHaveLength(1);
    expect(result[0].records).toEqual([]);
    const restored = await signBackIn();
    expect(restored.map(row => row.number)).toEqual(['NEW-2']);
    expect(restored[0].records).toEqual([]);
  });

  it('keeps work through a failed scan without exposing stale payment details', async () => {
    const [old] = await paidRows();
    await edit(old.caseKey, 'New parent', 0, { action: 'link' });
    advance(5000);
    login = generateToken(owner);
    returns(grant); returns(profile); returns({ code: 0, invoices: [paid], page_context: { has_more_page: true } });
    returns({}, 503);
    const failed = await post({ action: 'resume' });
    expect(failed.status).toBe(422);
    expect(await failed.text()).not.toMatch(/Earlier payer|Current payer|OLD-1|NEW-2|New parent/);
    expect((await signBackIn())[0].records[0].state.linkShared).toBe(true);
  });

  it('does not let an older login overwrite more recent progress', async () => {
    const [old] = await paidRows();
    const priorLogin = login;
    await edit(old.caseKey, 'New parent', 0, { action: 'link' });
    const [resumed] = await signBackIn();
    await edit(resumed.caseKey, 'New parent', 1, { action: 'register', course: 'Python 101' });
    const stale = await POST(request({ action: 'practice', caseKey: old.caseKey, journey: 'New parent',
      revision: 1, command: { action: 'reset' } }, priorLogin));
    expect(stale.status).toBe(409);
    expect((await signBackIn())[0].records[0].state.seats[0].course).toBe('Python 101');
  });

  it('preserves a step saved while a second login renews the connection', async () => {
    const [old] = await paidRows();
    advance(5000);
    const otherLogin = generateToken(owner);
    stub.mockImplementationOnce(async () => {
      await edit(old.caseKey, 'New parent', 0, { action: 'link' });
      return Response.json(grant);
    });
    returns(profile);
    const conflict = await POST(request({ action: 'resume' }, otherLogin));
    expect(conflict.status).toBe(409);
    expect((await signBackIn())[0].records[0].state.linkShared).toBe(true);
  });

  it('never presents a failed database write as saved progress', async () => {
    const [old] = await paidRows();
    const write = vi.spyOn(prisma.privateZohoConnection, 'updateMany')
      .mockRejectedValueOnce(new Error('fictional-storage-error'));
    try {
      const response = await post({ action: 'practice', caseKey: old.caseKey, journey: 'New parent',
        revision: 0, command: { action: 'link' } });
      expect(response.status).toBe(422);
      expect(await response.text()).not.toContain('fictional-storage-error');
      expect((await status()).view.rows[0].records).toEqual([]);
    } finally {
      write.mockRestore();
    }
    expect((await signBackIn()).map(row => row.number)).toEqual(['NEW-2']);
  });

  it('does not save steps in one-hour mode, even when Zoho issued a refresh token', async () => {
    returns({ ...grant, refresh_token: 'fictional-refresh' }); returns(profile);
    const pending = await (await post({ ...input, remember: false })).json();
    returns(pages(false));
    await post({ action: 'confirm', confirmation: pending.view.confirmation });
    advance(65000); returns(pages());
    const current = await (await post({ action: 'sync' })).json();
    await edit(current.view.rows[0].caseKey, 'New parent', 0, { action: 'link' });
    expect(await stored()).toBeNull();
    login = generateToken(owner);
    expect(await status()).toEqual({ view: null });
  });

  it('renews after an hour with a form POST, keeps the original baseline and preserves placements', async () => {
    await connect();
    advance(65000); returns(pages());
    const view = (await (await post({ action: 'sync' })).json()).view;
    expect(view.rows).toHaveLength(1);
    const edit = { action: 'practice', caseKey: view.rows[0].caseKey, journey: 'New parent' };
    const commands = [{ action: 'link' }, { action: 'register', course: 'Scratch 101' },
      { action: 'place', child: 'Ife James', group: 'Mon–Fri · 1 pm' }];
    for (const [revision, command] of commands.entries()) expect((await post({ ...edit, revision, command })).status).toBe(200);
    advance(3600000); returns(grant); returns(profile); returns(pages());
    const response = await post({ action: 'sync' });
    const next = (await response.json()).view;
    expect(next.rows).toHaveLength(1);
    expect(next.rows[0].records[0].state.seats[0].group).toBe('Mon–Fri · 1 pm');
    expect(next.started).toBe(view.started);
    expect(stub.mock.calls[4][0]).toBe('https://accounts.zoho.com/oauth/v2/token');
    expect(Object.fromEntries(new URLSearchParams(stub.mock.calls[4][1].body))).toEqual({
      grant_type: 'refresh_token', refresh_token: 'fictional-refresh', client_id: input.clientId, client_secret: input.clientSecret });
    expect(stub.mock.calls.every(([url]) => !url.includes('fictional-'))).toBe(true);
    expect(JSON.stringify(next)).not.toMatch(/fictional-|Earlier payer/);
    expect(await prisma.admissionsRehearsal.count()).toBe(0);
  });

  it('requires both the same owner and browser, including after a restart and new CMS login', async () => {
    const [, fresh] = await paidRows();
    await edit(fresh.caseKey, 'New parent', 0, { action: 'link' });
    const second = await prisma.user.create({ data: { email: 'other@example.invalid', password: 'unused', firstName: 'Another',
      lastName: 'Person', role: 'SUPERADMIN' } });
    const another = generateToken(second);
    expect((await GET(request(undefined, ''))).status).toBe(401);
    expect((await POST(request({ action: 'resume' }, another))).status).toBe(410);
    expect((await (await GET(request(undefined, another))).json()).view).toBeNull();
    advance(13000);
    login = generateToken(owner);
    expect((await POST(request({ action: 'resume' }, login, ''))).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(4);
    vi.resetModules();
    const restarted = await import('@/app/api/portal/admissions/zoho/route');
    expect(await (await restarted.GET(request())).json()).toEqual({ view: null, resumable: true });
    returns(grant); returns(profile); returns(pages());
    const response = await restarted.POST(request({ action: 'resume' }));
    const result = await response.json();
    expect(result.view.rows.map(r => r.number)).toEqual(['NEW-2']);
    expect(result.view.rows[0].records[0].state.linkShared).toBe(true);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const disconnected = await restarted.POST(request({ action: 'disconnect' }));
    expect(disconnected.cookies.getAll()[0].maxAge).toBe(0);
    expect(await stored()).toBeNull();
    expect((await post({ action: 'resume' })).status).toBe(410);
  });

  it('keeps credentials through a temporary error, then forgets a revoked refresh grant', async () => {
    await connect();
    advance(3600000); returns({}, 503);
    expect((await post({ action: 'sync' })).status).toBe(422);
    expect(await stored()).not.toBeNull();
    advance(65000); returns({ error: 'invalid_grant', details: 'fictional-secret' });
    const response = await post({ action: 'sync' });
    expect(response.status).toBe(410);
    expect(await response.text()).not.toContain('fictional-secret');
    expect(await stored()).toBeNull();
    expect(await status()).toEqual({ view: null });
  });

  it('rejects a changed organisation during renewal before requesting invoices', async () => {
    await connect();
    advance(3600000); returns(grant); returns({ code: 0, organization: { name: 'Different', organization_id: '123' } });
    expect((await post({ action: 'sync' })).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(5);
    expect(await stored()).toBeNull();
  });

  it('refreshes once on an early 401 and accepts a rotated token only after rechecking the profile', async () => {
    await connect();
    advance(60000);
    returns({}, 401); returns({ ...grant, refresh_token: 'fictional-rotated' }); returns(profile); returns(pages());
    expect((await post({ action: 'sync' })).status).toBe(200);
    advance(3600000);
    returns({ ...grant, scope: 'ZohoInvoice.invoices.ALL' });
    expect((await post({ action: 'sync' })).status).toBe(410);
    expect(new URLSearchParams(stub.mock.calls.at(-1)[1].body).get('refresh_token')).toBe('fictional-rotated');
    expect(await stored()).toBeNull();
  });

  it('refuses persistence without a refresh grant and cancels before any stored credentials or invoices', async () => {
    returns(grant); returns(profile);
    const missing = await post(input);
    expect(missing.status).toBe(422);
    expect(await missing.text()).toContain('refresh token');
    returns({ ...grant, refresh_token: 'fictional-refresh' }); returns(profile);
    expect((await post(input)).status).toBe(200);
    await post({ action: 'disconnect' });
    expect(await stored()).toBeNull();
    expect(stub).toHaveBeenCalledTimes(4);
  });

  it('rejects reuse after the account security version changes', async () => {
    await connect();
    owner = await prisma.user.update({ where: { id: owner.id }, data: { tokenVersion: { increment: 1 } } });
    expect((await GET(request())).status).toBe(401);
    login = generateToken(owner);
    expect((await post({ action: 'resume' })).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(3);
    expect(await stored()).toBeNull();
  });

  it('discards a grant that cannot be authenticated and never sends it to Zoho', async () => {
    await connect();
    await prisma.privateZohoConnection.update({ where: { ownerId: owner.id }, data: { sealed: 'invalid' } });
    advance(3600000);
    expect((await post({ action: 'sync' })).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(3);
    expect(await stored()).toBeNull();
  });

  it('expires an unused connection and never resumes it', async () => {
    await connect();
    advance(31 * 86400000); login = generateToken(owner);
    expect(await status()).toEqual({ view: null });
    expect(await stored()).toBeNull();
  });

  it('does not resurrect a connection disconnected during renewal', async () => {
    await connect();
    advance(3600000);
    stub.mockImplementationOnce(async () => {
      await post({ action: 'disconnect' });
      return Response.json(grant);
    });
    returns(profile);
    expect((await post({ action: 'sync' })).status).toBe(410);
    expect(await stored()).toBeNull();
    expect(stub).toHaveBeenCalledTimes(5);
  });
});
