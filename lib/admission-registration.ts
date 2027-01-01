import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { admissionPrices } from './admission-purchase';
import { admissionsBatchOpen } from './program-enrollment-availability';
import { validBirthday } from './learner-birthday';
import { parseContactNumber, phoneKey } from './phone-number';
import { whatsappChange } from './whatsapp';
import type { RegistrationOffer, RegistrationView, SelectionView } from './registration-types';

export type Tx = Prisma.TransactionClient;
export class RegistrationError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export function ensure(ok: unknown, message: string, status = 409): asserts ok {
  if (!ok) throw new RegistrationError(message, status);
}

export function field(value: unknown, name: string, max = 100) {
  ensure(typeof value === 'string' && value.trim() && value.length <= max && !/[\u0000-\u001f]/.test(value),
    'Check ' + name + '.', 400);
  return value.trim();
}

function emailOf(input: unknown) {
  const address = field(input, 'guardian email', 254).toLowerCase();
  ensure(/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address), 'Check guardian email.', 400);
  return address;
}

export const recordInclude = {
  learners: { orderBy: { id: 'asc' }, include: { selections: { orderBy: { id: 'asc' } } } },
} satisfies Prisma.AdmissionRegistrationInclude;
export type Registration = Prisma.AdmissionRegistrationGetPayload<{ include: typeof recordInclude }>;

export async function registrationOffers(tx: Tx, ids?: string[]): Promise<RegistrationOffer[]> {
  const classes = await tx.class.findMany({
    where: { isArchived: false, ...(ids && { id: { in: ids } }) },
    orderBy: [{ programId: 'asc' }, { batch: 'asc' }, { name: 'asc' }],
    select: {
      id: true, courseId: true, course: { select: { name: true } }, batch: true, slot: true, schedule: true,
      program: { select: { id: true, name: true, year: true, batches: true, type: true, startDate: true,
        batchSchedules: { select: { batchNumber: true, startDate: true, endDate: true } } } },
    },
  });
  return classes.filter(c => admissionsBatchOpen(c.program, c.batch)).map(c => ({
    id: c.id, programId: c.program.id, programName: c.program.name + ' · ' + c.program.year, batch: c.batch,
    courseId: c.courseId, courseName: c.course.name, time: [c.slot, c.schedule].filter(Boolean).join(' · '),
  }));
}

// An exact email can suggest a household to staff. It never creates a family link.
export async function directoryContact(tx: Tx, email: string) {
  const rows = await tx.parentGuardian.findMany({
    where: { OR: [{ emailNormalized: email }, { email: { equals: email, mode: 'insensitive' } }] },
    take: 2,
    select: { id: true, email: true, isActive: true, isPrimary: true, needsReview: true, userId: true,
      firstName: true, lastName: true, phone: true, phoneCountryCode: true,
      family: { select: { id: true, isArchived: true,
        students: { select: { id: true, firstName: true, lastName: true, dateOfBirth: true } } } } },
  });
  if (!rows.length) return null;
  const g = rows[0];
  ensure(rows.length === 1 && g.isPrimary && g.isActive && !g.needsReview && !g.family.isArchived &&
    g.email?.trim().toLowerCase() === email, 'This guardian needs a family review before registration access.');
  return g;
}

export async function lookupGuardian(tx: Tx, address: unknown) {
  const g = await directoryContact(tx, emailOf(address));
  if (!g) return null;
  return { id: g.id, name: g.firstName + ' ' + g.lastName,
    learners: g.family.students.map(({ id, firstName, lastName }) => ({ id, firstName, lastName })) };
}

export async function canReadRegistration(tx: Tx, row: Registration, parentUserId?: string) {
  if (row.revokedAt || row.archivedAt || row.isExample) return false;
  if (!row.guardianId) return !row.familyId && !parentUserId && row.learners.every(l => !l.studentId);
  if (!parentUserId) return false;
  const guardian = await tx.parentGuardian.findFirst({
    where: { id: row.guardianId, userId: parentUserId, familyId: row.familyId, isPrimary: true, isActive: true,
      needsReview: false, family: { isArchived: false } },
    select: { email: true, family: { select: { students: { select: { id: true } } } } },
  });
  return guardian?.email?.toLowerCase().trim() === row.email &&
    row.learners.every(l => !l.studentId || guardian.family.students.some(s => s.id === l.studentId));
}

export function auditRegistration(tx: Tx, id: string, actorId: string, action: string, before: Prisma.InputJsonObject = {},
  after: Prisma.InputJsonObject = {}) {
  return tx.accessEvent.create({ data: { actorId, targetId: id, action, reason: 'Admissions registration', before, after } });
}

type SelectionInput = { offerId: string; alternatives?: string[]; priceType: string; amount: number; reported?: boolean };
type LearnerInput = { studentId?: string; firstName: string; lastName: string; dob?: string; selections: SelectionInput[] };
export type CreateRegistration = {
  requestId: string; name: string; email: string; phone: string; country: string; guardianId?: string;
  approved: boolean; learners: LearnerInput[]; whatsapp?: unknown;
};

export async function createRegistration(tx: Tx, data: CreateRegistration, actorId: string) {
  const requestId = field(data.requestId, 'request identifier');
  ensure(/^[a-f0-9-]{36}$/i.test(requestId) && data.approved === true, 'Check the approved choices before saving.', 400);
  const prior = await tx.admissionRegistration.findUnique({ where: { requestId }, select: { id: true, createdById: true } });
  if (prior) {
    ensure(prior.createdById === actorId, 'Refresh the registration.');
    return prior.id;
  }
  const email = emailOf(data.email);
  const guardian = await directoryContact(tx, email);
  ensure(guardian ? data.guardianId === guardian.id : !data.guardianId, 'Check the guardian again before saving.');
  const country = guardian ? guardian.phoneCountryCode || 'NG' : field(data.country, 'phone country', 2);
  const phone = parseContactNumber(guardian ? guardian.phone : data.phone, country)?.number;
  ensure(phone, guardian ? 'Update the primary phone in Families first.' : 'Enter a valid guardian phone.', 400);
  const guardianName = guardian ? guardian.firstName + ' ' + guardian.lastName : field(data.name, 'guardian name');
  const pref = guardian ? null : whatsappChange(data.whatsapp, { phone, phoneCountryCode: country }, null, actorId, 'STAFF');
  ensure(Array.isArray(data.learners) && data.learners.length > 0 && data.learners.length <= 20, 'Check the learners.', 400);
  const offerIds = data.learners.flatMap(l => Array.isArray(l?.selections) ?
    l.selections.flatMap(s => [s?.offerId, ...(Array.isArray(s?.alternatives) ? s.alternatives : [])]) : []);
  ensure(offerIds.every(id => typeof id === 'string'), 'Check the course choices.', 400);
  const offers = await registrationOffers(tx, [...new Set(offerIds)]);
  const prices = await admissionPrices(tx);
  const used = new Set<string>();
  const learners = data.learners.map(input => {
    ensure(input && Array.isArray(input.selections) && input.selections.length && input.selections.length <= 24,
      'Choose a batch for each learner.', 400);
    const student = guardian?.family.students.find(s => s.id === input.studentId);
    ensure(!input.studentId || student, 'Check the selected learner.');
    ensure(!input.dob || validBirthday(input.dob), 'Enter a valid birthday.', 400);
    const firstName = student ? student.firstName : field(input.firstName, 'first name');
    const lastName = student ? student.lastName : field(input.lastName, 'last name');
    const dateOfBirth = student ? student.dateOfBirth : input.dob ? new Date(input.dob) : null;
    const fullName = (firstName + ' ' + lastName).replace(/\s+/g, ' ').toLowerCase();
    ensure(!used.has(fullName), 'Add another batch under the same learner.');
    used.add(fullName);
    ensure(student || !guardian?.family.students.some(s => (s.firstName + ' ' + s.lastName).toLowerCase() === fullName),
      'Choose the existing learner from the family.');
    const selections = input.selections.map(item => {
      const offer = offers.find(o => o.id === item?.offerId);
      const price = prices.find(p => p.priceType === item?.priceType);
      ensure(offer && price && price.amount === item.amount, 'The batch or fee has changed. Refresh and review your choices.');
      const alternate = item.alternatives ?? [];
      ensure(Array.isArray(alternate) && alternate.length <= 60, 'Check the alternative choices.', 400);
      const approvedOffers = [...new Set([offer.id, ...alternate])].map(id => {
        const allowed = offers.find(o => o.id === id && o.programId === offer.programId && o.batch === offer.batch);
        ensure(allowed, 'Only open choices within the selected batch can be approved.');
        return allowed;
      });
      const duplicateKey = createHash('sha256').update(JSON.stringify([email, fullName, offer.programId, offer.batch])).digest('hex');
      return {
        duplicateKey, programId: offer.programId, programName: offer.programName, batch: offer.batch,
        courseId: offer.courseId, courseName: offer.courseName, preferredTime: offer.time, approvedOffers,
        priceType: price.priceType, priceLabel: price.label, quotedAmount: price.amount,
        reportedAt: item.reported === true ? new Date() : null,
      };
    });
    return { firstName, lastName, studentId: student?.id, dateOfBirth, selections: { create: selections } };
  });
  for (const learner of learners) {
    if (!learner.studentId) continue;
    const exists = await tx.programEnrollment.findFirst({
      where: { studentId: learner.studentId, status: { not: 'DROPPED' },
        OR: learner.selections.create.map(s => ({ programId: s.programId, batchNumber: s.batch })) },
      select: { id: true },
    });
    ensure(!exists, 'This learner already has an enrolment for that batch. Check Enrollments.');
  }
  const row = await tx.admissionRegistration.create({ data: {
    requestId, createdById: actorId, email, guardianName, phone, country, guardianId: guardian?.id,
    familyId: guardian?.family.id, ...(pref && { whatsapp: JSON.parse(JSON.stringify(pref)) }), learners: { create: learners },
  }, select: { id: true } });
  await auditRegistration(tx, row.id, actorId, 'Registration created');
  return row.id;
}

type Item = Registration['learners'][number]['selections'][number];
function approved(item: Item) {
  return item.approvedOffers as unknown as RegistrationOffer[];
}

export async function registrationView(tx: Tx, row: Registration): Promise<RegistrationView> {
  return (await registrationViews(tx, [row]))[0];
}

export type RegistrationSource = Pick<Registration, 'id' | 'guardianName' | 'guardianId' | 'familyId' | 'revision'> & {
  learners: (Pick<Registration['learners'][number], 'studentId' | 'firstName' | 'lastName'> & { selections: Item[] })[];
};

// Share the same live payment and availability checks across the family view,
// the staff detail and the queue, with one set of lookups per page of records.
export async function registrationViews(tx: Tx, rows: RegistrationSource[]): Promise<RegistrationView[]> {
  const learners = rows.flatMap(row => row.learners);
  const selections = learners.flatMap(l => l.selections);
  const offerIds = [...new Set(selections.flatMap(item => approved(item).map(o => o.id)))];
  const studentIds = [...new Set(learners.flatMap(l => l.studentId ? [l.studentId] : []))];
  const [offers, prices, enrolments] = await Promise.all([
    registrationOffers(tx, offerIds), admissionPrices(tx),
    tx.programEnrollment.findMany({
      where: { studentId: { in: studentIds }, status: { not: 'DROPPED' },
        programId: { in: [...new Set(selections.map(i => i.programId))] } },
      select: { id: true, studentId: true, student: { select: { familyId: true } },
        programId: true, batchNumber: true, originalBatchNumber: true,
        paymentStatus: true, status: true, priceAmount: true, priceType: true, requestedCourseId: true, class: { select: { courseId: true } } },
    }),
  ]);
  const byOffer = new Map(offers.map(o => [o.id, o]));
  const byStudent = new Map<string, typeof enrolments>();
  for (const e of enrolments) {
    if (!byStudent.has(e.studentId)) byStudent.set(e.studentId, []);
    byStudent.get(e.studentId).push(e);
  }
  return rows.map(row => {
    const items = row.learners.flatMap(l => l.selections.map((s): SelectionView => {
      const matches = (byStudent.get(l.studentId) || []).filter(e => row.familyId && e.student.familyId === row.familyId && e.programId === s.programId &&
        (e.id === s.enrollmentId || (e.originalBatchNumber ?? e.batchNumber) === s.batch));
      const e = matches.length === 1 ? matches[0] : null;
      const eligible = approved(s).flatMap(a => {
        const o = byOffer.get(a.id);
        return o && o.programId === s.programId && o.batch === s.batch && a.courseId === o.courseId && a.time === o.time ? [o] : [];
      });
      const open = eligible.some(o => o.courseId === s.courseId && o.time === s.preferredTime) &&
        prices.some(p => p.priceType === s.priceType && p.amount === s.quotedAmount);
      let status: SelectionView['status'] = s.reportedAt ? 'Payment reported' : open ? 'Unpaid' : 'Check with Admissions';
      if (matches.length || s.enrollmentId) {
        status = 'Check with Admissions';
        if (e && (s.enrollmentId ? s.enrollmentId === e.id : (e.class?.courseId ?? e.requestedCourseId) === s.courseId)
          && ['CONFIRMED', 'COMPLETED'].includes(e.paymentStatus)) {
          status = e.status === 'COMPLETED' ? 'Completed' : e.status === 'ASSIGNED' ? 'Placed' : 'Awaiting placement';
        }
      }
      const paid = ['Awaiting placement','Placed','Completed'].includes(status) && e?.priceAmount;
      const rate = paid && prices.find(p => p.priceType === e.priceType && p.amount === e.priceAmount);
      return { id: s.id, learner: l.firstName + ' ' + l.lastName, programme: s.programName, batch: s.batch,
        course: s.courseName, time: s.preferredTime, amount: paid ? e.priceAmount : s.quotedAmount,
        price: paid ? rate?.label || 'Confirmed fee' : s.priceLabel, status,
        alternatives: status === 'Unpaid' ? eligible.filter(o => o.courseId !== s.courseId || o.time !== s.preferredTime) : [] };
    }));
    return { id: row.id, name: row.guardianName, revision: row.revision, linked: !!row.guardianId, items };
  });
}

export async function staffDetail(tx: Tx, row: Registration) {
  const guardian = row.guardianId && await tx.parentGuardian.findUnique({ where: { id: row.guardianId }, select: { userId: true } });
  const held = !row.revokedAt && !!row.guardianId && (!guardian?.userId || !await canReadRegistration(tx, row, guardian.userId));
  return {
    ...await registrationView(tx, row), held, email: row.email, phone: row.phone, revoked: !!row.revokedAt, isExample: row.isExample,
    placements: row.familyId && !row.isExample && !row.revokedAt ? row.learners.flatMap(l =>
      l.selections.filter(s => s.enrollmentId).map(s => ({ selectionId: s.id, enrollmentId: s.enrollmentId, familyId: row.familyId }))) : [],
    verifiedAt: row.verifiedAt, lastSentAt: row.lastSentAt, createdAt: row.createdAt,
    history: await tx.accessEvent.findMany({ where: { targetId: row.id }, orderBy: { createdAt: 'desc' },
      take: 12, select: { action: true, createdAt: true } }),
  };
}

// Reference an already confirmed CMS purchase. This never creates a household,
// confirms money, enrols or places a learner, or grants household access.
export async function attachPurchase(tx: Tx, row: Registration, actorId: string, ref: unknown) {
  ensure(!row.isExample, 'This family cannot be linked to a purchase.', 403);
  const reference = field(ref, 'purchase reference', 40).toUpperCase();
  const guardian = await directoryContact(tx, row.email);
  const mismatch = 'Check the verified family, learner, batch and confirmed purchase. No change was made.';
  ensure(guardian && (!row.guardianId || (row.guardianId === guardian.id && row.familyId === guardian.family.id))
    && phoneKey(guardian.phone, guardian.phoneCountryCode) === phoneKey(row.phone, row.country), mismatch);
  const purchase = await tx.admissionPurchase.findUnique({
    where: { id: reference },
    select: { familyId: true, payment: { select: { allocations: { select: {
      familyId: true, studentId: true, enrollment: { select: { id: true, studentId: true, paymentStatus: true,
        status: true, programId: true, batchNumber: true, requestedCourseId: true, class: { select: { courseId: true } } } },
    } } } } },
  });
  ensure(purchase?.familyId === guardian.family.id && purchase.payment?.allocations.length, mismatch);
  const touched = new Set<string>();
  for (const allocation of purchase.payment.allocations) {
    const e = allocation.enrollment;
    const student = guardian.family.students.find(s => s.id === e.studentId);
    ensure(student && allocation.studentId === student.id && allocation.familyId === purchase.familyId &&
      e.status !== 'DROPPED' && ['CONFIRMED', 'COMPLETED'].includes(e.paymentStatus), mismatch);
    const matches = row.learners.filter(l => l.studentId ? l.studentId === student.id :
      l.firstName.toLowerCase() === student.firstName.toLowerCase() && l.lastName.toLowerCase() === student.lastName.toLowerCase()
      && (!l.dateOfBirth || l.dateOfBirth.toISOString().slice(0,10) === student.dateOfBirth?.toISOString().slice(0,10)));
    const learner = matches[0];
    ensure(matches.length === 1, mismatch);
    if (!learner.studentId) {
      const candidates = guardian.family.students.filter(s => s.firstName.toLowerCase() === learner.firstName.toLowerCase() &&
        s.lastName.toLowerCase() === learner.lastName.toLowerCase() &&
        (!learner.dateOfBirth || s.dateOfBirth?.getTime() === learner.dateOfBirth.getTime()));
      ensure(candidates.length === 1, mismatch);
    }
    const item = learner.selections.find(s => s.programId === e.programId && s.batch === e.batchNumber &&
      s.courseId === (e.class?.courseId || e.requestedCourseId));
    ensure(item && !item.enrollmentId && !touched.has(item.id), mismatch);
    touched.add(item.id);
    learner.studentId = student.id;
    await tx.registrationLearner.update({ where: { id: learner.id }, data: { studentId: student.id } });
    await tx.registrationSelection.update({ where: { id: item.id }, data: { enrollmentId: e.id } });
  }
  await tx.admissionRegistration.update({ where: { id: row.id }, data: {
    guardianId: guardian.id, familyId: guardian.family.id, revision: { increment: 1 },
    linkHash: null, linkExpiresAt: null, sessionHash: null, sessionEndsAt: null,
  } });
  await auditRegistration(tx, row.id, actorId, 'Confirmed purchase linked', {}, { selections: [...touched], reference });
}

export async function changeSelection(tx: Tx, row: Registration, actorId: string,
  input: { action: 'edit' | 'report'; revision: number; selectionId: string; offerId?: string }) {
  const view = await registrationView(tx, row);
  const item = view.items.find(i => i.id === input.selectionId);
  ensure(item?.status === 'Unpaid' && row.revision === input.revision, 'This selection changed. Refresh before continuing.');
  const offer = item.alternatives.find(o => o.id === input.offerId);
  const report = input.action === 'report';
  ensure(report || (input.action === 'edit' && offer), 'Choose an approved alternative in this batch.');
  const result = await tx.admissionRegistration.updateMany({
    where: { id: row.id, revision: row.revision, revokedAt: null }, data: { revision: { increment: 1 } },
  });
  ensure(result.count === 1, 'This registration changed. Refresh before continuing.');
  await tx.registrationSelection.update({ where: { id: item.id }, data: report ? { reportedAt: new Date() } :
    { courseId: offer.courseId, courseName: offer.courseName, preferredTime: offer.time } });
  await auditRegistration(tx, row.id, actorId, report ? 'Payment reported' : 'Selection updated',
    { selectionId: item.id, course: item.course, time: item.time },
    report ? { selectionId: item.id } : { selectionId: item.id, course: offer.courseName, time: offer.time });
}
