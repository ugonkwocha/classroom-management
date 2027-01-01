import { createHmac, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import prisma from './prisma';
import { admissionPrices, recordPurchase } from './admission-purchase';
import { supportedInvoice } from './admission-pricing';
import { assignmentEmail } from './zoho-placement';
import { zohoTrialOrganizationDigest } from './admissions-review-environment';
import { checkOfficer, placeWaitlisted } from './admissions-placement';
import { assignmentAddresses, assignmentRecipients, notifyAdmissionsPlacement } from './enrollment-notifications';
import { check, nameOf, readRegistration, searchWordPress, suggest } from './zoho-matching';
import { prepare, createIntake, recordImport } from './zoho-intake';
import type { InvoiceHint } from './zoho-invoice-trial';
import { admissionsBatchOpen } from './program-enrollment-availability';
import { phoneKey } from './phone-number';
import type { CmsRequest, CmsResult, FamilyDetail, FamilyMatch, PrivatePayment } from './zoho-admissions';

type Directory = Prisma.TransactionClient;
const familySelect = {
  id: true, displayName: true, guardians: {
    where: { isActive: true, isPrimary: true }, take: 2,
    select: { id: true, firstName: true, lastName: true, phoneNormalized: true, needsReview: true },
  },
} as const;
function summary(family: Prisma.FamilyGetPayload<{ select: typeof familySelect }>): FamilyMatch {
  const primary = family.guardians.length === 1 && family.guardians[0];
  return { id: family.id, name: family.displayName, guardian: primary ? nameOf(primary) : '',
    ending: primary ? primary.phoneNormalized?.slice(-4) || '' : '' };
}

const validId = (id: unknown) => typeof id === 'string' && !!id.trim() && id.length <= 100;

async function search(query: string) {
  const text = typeof query === 'string' ? query.trim() : '';
  check(text.length >= 3 && text.length <= 100 && !/[\x00-\x1f]/.test(text),
    'Use at least three characters of a name or a full guardian contact.');
  const digits = text.replace(/[\s().-]/g, '');
  const byPhone = /^\+?\d+$/.test(digits);
  const phone = byPhone && (phoneKey(text) || digits.replace(/^\+/, ''));
  const byEmail = text.includes('@');
  const where: Prisma.FamilyWhereInput = { isArchived: false };
  if (byPhone || byEmail) {
    check(!byPhone || (phone.length >= 7 && phone.length <= 15), 'Enter the full guardian phone number.');
    where.guardians = { some: { isActive: true, ...(byEmail ? { emailNormalized: text.toLowerCase() } :
      { OR: [{ phoneNormalized: phone }, { whatsapp: { is: { number: '+' + phone } } }] }) } };
  } else {
    check(!/[%_\\]/.test(text), 'Search by family, guardian or learner name.');
    const words = text.split(/\s+/);
    check(words.length <= 6, 'Try a shorter name.');
    const contains = (word: string) => ({ contains: word, mode: 'insensitive' as const });
    const person = words.map(word => ({ OR: [{ firstName: contains(word) }, { lastName: contains(word) }] }));
    where.OR = [{ displayName: contains(text) }, { guardians: { some: { isActive: true, AND: person } } },
      { students: { some: { AND: person } } }];
  }
  const matches = await prisma.family.findMany({ where, select: familySelect, orderBy: { displayName: 'asc' }, take: 12 });
  return matches.map(summary);
}

async function batchOptions(tx: Directory, students: {
  id: string; enrollments: { programId: string; batchNumber: number; status: string }[];
}[] = []) {
  const programs = await tx.program.findMany({
    where: { classes: { some: { isArchived: false } } }, orderBy: { startDate: 'asc' },
    select: { id: true, name: true, year: true, type: true, batches: true, startDate: true,
      batchSchedules: { select: { batchNumber: true, startDate: true, endDate: true } } },
  });
  const open = programs.filter(p => Array.from({ length: p.batches }, (_, i) => i + 1).some(b => admissionsBatchOpen(p, b)));
  const groups = await tx.class.findMany({
    where: { isArchived: false, programId: { in: open.map(p => p.id) } }, orderBy: { name: 'asc' },
    select: { id: true, programId: true, batch: true, courseId: true, name: true, schedule: true, slot: true,
      capacity: true, students: true, enrollments: { where: { status: 'ASSIGNED' }, select: { studentId: true } },
      course: { select: { name: true, emailTemplate: { select: { isActive: true } } } } },
  });
  const options: FamilyDetail['options'] = [];
  for (const program of open) {
    const programId = program.id;
    for (let batch = 1; batch <= program.batches; batch++) {
      const choices = groups.filter(g => g.programId === programId && g.batch === batch);
      if (!choices.length || !admissionsBatchOpen(program, batch)) continue;
      const assigned = new Set<string>();
      const waitlisted: string[] = [];
      for (const student of students) {
        for (const e of student.enrollments) {
          if (e.programId !== programId || e.batchNumber !== batch) continue;
          if (e.status === 'ASSIGNED') assigned.add(student.id);
          else if (e.status === 'WAITLIST') waitlisted.push(student.id);
        }
      }
      const availableGroups = choices.map(group => {
        const taken = new Set([...group.students, ...group.enrollments.map(e => e.studentId)]);
        for (const id of taken) assigned.add(id);
        return { id: group.id, name: group.name, courseId: group.courseId, course: group.course.name,
          schedule: [group.slot, group.schedule].filter(Boolean).join(' · '),
          available: Math.max(0, group.capacity - taken.size), template: !!group.course.emailTemplate?.isActive };
      });
      options.push({ programId, program: program.name + ' · ' + program.year, batch, groups: availableGroups,
        assigned: students.filter(s => assigned.has(s.id)).map(s => s.id), waitlisted });
    }
  }
  return options;
}

export async function details(tx: Directory, familyId: string, row: PrivatePayment): Promise<FamilyDetail> {
  check(validId(familyId), 'Select a family from the directory.');
  const family = await tx.family.findFirst({
    where: { id: familyId, isArchived: false },
    select: { ...familySelect, guardians: { where: { isActive: true },
      select: { ...familySelect.guardians.select, isPrimary: true, isActive: true, email: true } }, students: { orderBy: { firstName: 'asc' }, select: {
      id: true, firstName: true, lastName: true, email: true,
      enrollments: { where: { OR: [
        { status: { in: ['ASSIGNED', 'WAITLIST'] } },
        { status: 'COMPLETED', classId: { not: null }, id: { in: row.enrolment?.seats.map(s => s.enrollmentId).filter(Boolean) ?? [] } },
      ] },
        select: { id: true, classId: true, status: true, programId: true, batchNumber: true, originalBatchNumber: true, placementChangedAt: true,
          class: { select: { name: true, schedule: true, course: { select: { name: true } } } } } },
    } } },
  });
  check(family, 'This family is unavailable. Check the family in the CMS.');
  const primary = family.guardians.filter(g => g.isPrimary);
  const guardian = primary.length === 1 && primary[0];
  const draft = row.enrolment;
  const warning = !guardian || guardian.needsReview ? 'The primary guardian needs review in the CMS.' :
    draft && (draft.guardianId !== guardian.id || draft.seats.some(s => !family.students.some(c => c.id === s.studentId))) ?
      'The guardian or learner link changed. Review the family in the CMS.' :
      !family.students.length ? 'This family has no learners in the CMS.' : '';
  const options = await batchOptions(tx, family.students);
  const students: FamilyDetail['students'] = family.students.map(child => ({ id: child.id, name: nameOf(child) }));
  // A placement made through the regular staff screens supersedes the saved
  // checkpoint. Never infer a link from a matching name or a new enrolment.
  if (draft?.seats[0]?.enrollmentId && !warning) {
    const logs = await tx.emailLog.findMany({
      where: { eventType: 'CLASS_ASSIGNMENT', enrollmentId: { in: draft.seats.map(s => s.enrollmentId) } },
      orderBy: { createdAt: 'desc' }, select: { enrollmentId: true, classId: true, recipientEmail: true, status: true, createdAt: true },
    });
    for (const seat of draft.seats) {
      const child = family.students.find(c => c.id === seat.studentId);
      const enrollment = child.enrollments.find(e => e.id === seat.enrollmentId &&
        e.programId === draft.programId && (e.originalBatchNumber ?? e.batchNumber) === draft.batch);
      check(enrollment, 'This enrolment changed. Check its status in Enrollments.');
      seat.classId = enrollment.classId;
      const item = students.find(s => s.id === child.id);
      if (!seat.classId) {
        item.recipients = assignmentAddresses(assignmentRecipients({ ...child, family: { isArchived: false, guardians: family.guardians } }));
      } else {
        if (enrollment.class) item.placement = {
          course: enrollment.class.course.name, name: enrollment.class.name, schedule: enrollment.class.schedule, batch: enrollment.batchNumber,
          active: enrollment.status === 'ASSIGNED',
        };
        const entries = logs.filter(log => log.enrollmentId === enrollment.id && log.classId === seat.classId &&
          (!enrollment.placementChangedAt || log.createdAt >= enrollment.placementChangedAt));
        item.emailStatus = assignmentEmail(entries).email;
      }
    }
  }
  return { ...summary({ ...family, guardians: primary }), guardianId: guardian ? guardian.id : '', warning, students, options,
    prices: draft?.seats[0]?.enrollmentId ? [] : await admissionPrices(tx) };
}

export function invoiceEventId(row: PrivatePayment) {
  return createHmac('sha256', process.env.JWT_SECRET)
    .update(JSON.stringify(['staging-admissions', zohoTrialOrganizationDigest, row.id])).digest('hex');
}

export async function enrol(tx: Directory, row: PrivatePayment, cmd: Extract<CmsRequest['command'], { kind: 'enrol' }>,
  family: FamilyDetail, first: FamilyDetail['options'][number], actorId: string,
  registrationOptions?: FamilyDetail['options']) {
  check(!row.enrolment?.seats[0]?.enrollmentId && cmd.staging === true && cmd.confirmed === true &&
    family.guardianId === cmd.guardianId, 'Check the family and confirm your selection before enrolling on staging.');
  check(Array.isArray(cmd.seats) && cmd.seats.length && (registrationOptions ?
    cmd.seats.length === registrationOptions.length : cmd.seats.length <= family.students.length),
    'Select the learners covered by this payment.');
  // The first audit event doubles as a unique replay guard across reconnects.
  // Shared payment amounts are computed from the current CMS catalogue only.
  const eventId = invoiceEventId(row);
  check(!await tx.accessEvent.findUnique({ where: { id: eventId } }),
    'Already used on staging. Check Enrollments before using another invoice.');
  check(supportedInvoice(row), 'Review this invoice. Only whole-naira payments can be enrolled.');
  const rates = cmd.seats.map(pick => {
    const rate = family.prices.find(p => p.priceType === pick?.priceType);
    check(rate && pick.priceAmount === rate.amount, 'Pricing changed or is unavailable. Reopen the family and review each price.');
    return rate;
  });
  check(rates.reduce((sum, price) => sum + price.amount, 0) === row.total,
    'Review the learner prices. Their total must match the paid invoice before anyone can be enrolled.');
  const records = [];
  const seats: PrivatePayment['enrolment']['seats'] = [];
  for (const [i, pick] of cmd.seats.entries()) {
    const option = registrationOptions ? registrationOptions[i] : first;
    const student = family.students.find(s => s.id === pick?.studentId);
    check(student && !seats.some(s => s.studentId === student.id && (s.programId ?? first.programId) === option.programId &&
      (s.batch ?? first.batch) === option.batch) && !option.assigned.includes(student.id),
      'Choose distinct learners from this family who are available for this batch.');
    const group = option.groups.find(g => g.courseId === pick.courseId);
    check(group, 'Choose a course offered in this batch.');
    const key = { studentId: student.id, programId: option.programId, batchNumber: option.batch };
    const existing = await tx.programEnrollment.findMany({ where: { ...key, status: { not: 'DROPPED' } },
      include: { _count: { select: { paymentRecords: true } } } });
    const prior = existing[0];
    check(!prior || (existing.length === 1 && prior.status === 'WAITLIST' && !prior.classId &&
      prior.paymentStatus === 'PENDING' && !prior._count.paymentRecords),
    'An enrolment or payment already exists for this learner. Check Enrollments.');
    if (prior) checkOfficer(prior, actorId);
    const price = { requestedCourseId: group.courseId, priceType: rates[i].priceType, priceAmount: rates[i].amount };
    const enrollment = prior
      ? await tx.programEnrollment.update({ where: { id: prior.id }, data: { paymentStatus: 'CONFIRMED', ...price } })
      : await tx.programEnrollment.create({ data: { ...key, status: 'WAITLIST', paymentStatus: 'CONFIRMED', ...price } });
    await tx.student.update({ where: { id: student.id }, data: { paymentStatus: 'CONFIRMED' } });
    records.push(await tx.enrollmentPaymentRecord.create({ data: { source: 'EXISTING_FAMILY', familyId: family.id,
      studentId: student.id, enrollmentId: enrollment.id, amountConfirmed: enrollment.priceAmount,
      paymentProofNote: 'Staging test at CMS price', crmSyncStatus: 'SKIPPED', confirmedById: actorId } }));
    await tx.accessEvent.create({ data: { ...(!seats.length && { id: eventId }), actorId, targetId: enrollment.id,
      action: 'enrol', reason: 'Staging test', before: { paymentStatus: prior?.paymentStatus ?? null, priceAmount: prior?.priceAmount ?? null, priceType: prior?.priceType ?? null },
      after: { ...key, ...price, paymentStatus: 'CONFIRMED' } } });
    seats.push({ enrollmentId: enrollment.id, studentId: student.id, courseId: group.courseId, classId: null,
      ...(registrationOptions && { programId: option.programId, batch: option.batch }) });
  }
  const purchase = await recordPurchase(tx, records, row.total, actorId, true);
  row.enrolment = { version: randomUUID(), savedAt: new Date().toISOString(), familyId: family.id, guardianId: family.guardianId,
    programId: first.programId, batch: first.batch, seats };
  return purchase;
}

export async function cmsAdmissions(rows: PrivatePayment[], request: CmsRequest, actorId: string,
  save?: (tx: Directory) => Promise<void>, hints?: Map<string, InvoiceHint>): Promise<{ changed: boolean; result: CmsResult }> {
  const row = rows.find(r => r.caseKey === request.caseKey);
  check(row, 'This paid invoice changed. Reopen Admissions.');
  const current = row.enrolment;
  const cmd = request.command;
  // Registration seats are placed by enrolment ID through GroupPlacement.
  // A student ID alone cannot identify a batch for these payments.
  check(!current?.seats.some(s => s.programId), 'Open this purchase in Registrations or Enrollments.');
  check(cmd && typeof cmd === 'object' && (current?.version ?? null) === request.version,
    'This enrolment changed. Reopen the invoice for the latest version.');
  if (cmd.kind === 'suggest' || cmd.kind === 'wordpress' || cmd.kind === 'prepare' || cmd.kind === 'intake') {
    check(!current, 'Already enrolled. Reopen the linked family.');
    if (cmd.kind === 'suggest') return { changed: false, result: { suggestions: await suggest(rows, cmd.keys, hints) } };
    if (cmd.kind === 'wordpress') return { changed: false, result: {
      registrations: await searchWordPress(cmd.query, cmd.submission === true) } };
  }
  if (cmd.kind === 'search') {
    check(!current, 'Reopen the linked family.');
    return { changed: false, result: { matches: await search(cmd.query) } };
  }
  // Keep outbound reads outside the database transaction.
  const registration = (cmd.kind === 'prepare' || cmd.kind === 'intake') && cmd.source
    ? await readRegistration(cmd.source) : undefined;
  if (cmd.kind === 'prepare') {
    const intake = await prisma.$transaction(async tx => prepare(tx, await batchOptions(tx), registration));
    return { changed: false, result: { intake } };
  }
  const previous = JSON.stringify(current);
  const outcome = await prisma.$transaction(async tx => {
    if (cmd.kind === 'intake') {
      const input = await createIntake(tx, cmd, actorId, registration);
      const family = await details(tx, input.familyId, row);
      check(!family.warning, family.warning);
      const option = family.options.find(o => o.programId === cmd.programId && o.batch === cmd.batch);
      check(option, 'Choose an open batch with available courses.');
      await enrol(tx, row, { kind: 'enrol', staging: true, confirmed: true, familyId: input.familyId,
        guardianId: input.guardianId, seats: input.seats, programId: option.programId, batch: option.batch }, family, option, actorId);
      if (registration) await recordImport(tx, actorId, row.enrolment, registration, input.mappingId, input.guardian);
      await save?.(tx);
      return { changed: true, family: await details(tx, input.familyId, row) };
    }
    if (cmd.kind === 'clear') {
      check(current && !current.seats[0]?.enrollmentId, 'Manage staging placements in Enrollments.');
      delete row.enrolment;
      await save?.(tx);
      return { changed: true };
    }
    check(cmd.kind === 'open' || cmd.kind === 'enrol' || cmd.kind === 'place', 'Unknown action.');
    const familyId = cmd.kind === 'place' ? current?.familyId : cmd.familyId;
    check(!current || current.familyId === familyId, 'Reopen the linked family.');
    let family = await details(tx, familyId, row);
    if (cmd.kind === 'open') {
      const changed = JSON.stringify(current) !== previous;
      if (changed) {
        current.version = randomUUID();
        await save?.(tx);
      }
      return { changed, family };
    }
    check(!family.warning, family.warning);
    const target = cmd.kind === 'enrol' ? cmd : current;
    const option = family.options.find(p => p.programId === target?.programId && p.batch === target.batch);
    check(option, 'This programme or batch is no longer open. Refresh the class list.');
    let placement: Parameters<typeof notifyAdmissionsPlacement>[0] | undefined;
    if (cmd.kind === 'enrol') {
      await enrol(tx, row, cmd, family, option, actorId);
    } else {
      const seat = current?.seats.find(s => s.studentId === cmd.studentId);
      check(seat?.enrollmentId && !seat.classId, 'Select a waitlisted learner.');
      const group = option.groups.find(g => g.id === cmd.classId && g.courseId === seat.courseId);
      check(group && !option.assigned.includes(seat.studentId), 'Check the learner, course and current class availability.');
      const recipients = family.students.find(s => s.id === seat.studentId).recipients;
      check(recipients?.some(r => r.startsWith('Guardian · ')), 'Add an eligible guardian email before placing this learner.');
      check(JSON.stringify(recipients) === JSON.stringify(cmd.recipients), 'Recipients changed. Refresh classes and check the email list.');
      const enrollment = await tx.programEnrollment.findUniqueOrThrow({ where: { id: seat.enrollmentId } });
      placement = { ...await placeWaitlisted(tx, enrollment, group.id, actorId), expectedRecipients: recipients };
      current.version = randomUUID();
      current.savedAt = new Date().toISOString();
    }
    family = await details(tx, familyId, row);
    await save?.(tx);
    return { changed: true, family, placement };
  }, { isolationLevel: 'Serializable', timeout: 10000 });
  if (outcome.placement) {
    const child = outcome.family.students.find(s => s.id === outcome.placement.studentId);
    child.emailStatus = await notifyAdmissionsPlacement(outcome.placement);
  }
  return { changed: outcome.changed, result: { family: outcome.family } };
}
