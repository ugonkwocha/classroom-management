import { admissionPrices } from './admission-purchase';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { getSelectedFormOptions, findFluentFormOptionMapping } from './fluent-form-option-matching';
import { ensurePaidFamily, ensurePaidStudent } from './paid-registration-utils';
import { guardianPhoneMatch, phoneVariants, requireGuardianPhone } from './guardian-phone';
import { check, nameOf } from './zoho-matching';
import { validBirthday } from './learner-birthday';
import type { ExternalRegistrationResult } from './wordpress-registrations';
import type { FamilyDetail, Intake, IntakeCommand, NewGuardian, PersonInput, PrivateEnrolment } from './zoho-admissions';

type Tx = Prisma.TransactionClient;
type Registration = ExternalRegistrationResult;
const clean = (text: unknown) => typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '';
const normal = (person: PersonInput) => [clean(person.firstName), clean(person.lastName)].join(' ').toLowerCase();

function registrationBirthday(value?: string | null) {
  const text = clean(value);
  if (!text) return undefined;
  const error = 'Check the learner date of birth in WordPress.';
  // Keep date-only and timestamp imports on the submitted calendar day.
  const date = new Date(text);
  check(Number.isFinite(date.getTime()), error);
  const day = /^\d{4}-\d{2}-\d{2}(?:$|T| )/.test(text) ? text.slice(0, 10) : date.toISOString().slice(0, 10);
  check(validBirthday(day), error);
  return day;
}

function person(input: PersonInput) {
  const firstName = clean(input?.firstName), lastName = clean(input?.lastName), email = clean(input?.email);
  check(firstName && lastName && firstName.length <= 100 && lastName.length <= 100, 'Check the first and last names.');
  check(!email || (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)), 'Check the email addresses.');
  return { firstName, lastName, email };
}

async function contacts(tx: Tx, guardian: NewGuardian) {
  const email = clean(guardian.email).toLowerCase();
  const keys = phoneVariants(guardian.phone, guardian.phoneCountryCode).filter(n => n.length >= 7);
  if (!keys.length && !email) return [];
  const matches = await tx.family.findMany({
    where: { isArchived: false, guardians: { some: { OR: [
      ...(email ? [{ emailNormalized: email }] : []),
      ...(keys.length ? [guardianPhoneMatch(guardian.phone, guardian.phoneCountryCode),
        { whatsapp: { is: { number: { in: keys.map(key => '+' + key) } } } }] : []),
    ] } } },
    select: { id: true, displayName: true, guardians: { where: { isPrimary: true, isActive: true }, take: 2,
      select: { firstName: true, lastName: true, phoneNormalized: true, needsReview: true } },
      students: { select: { id: true, firstName: true, lastName: true } } }, take: 12,
  });
  return matches.map(f => {
    const g = f.guardians.length === 1 && f.guardians[0];
    return { id: f.id, name: f.displayName, guardian: g && !g.needsReview ? nameOf(g) : '',
      ending: g ? g.phoneNormalized?.slice(-4) || '' : '', students: f.students.map(s => ({ id: s.id, name: nameOf(s) })) };
  });
}

async function mapped(tx: Tx, r: Registration) {
  const formId = r.sourceFormId;
  const used = await tx.confirmedRegistrationImport.findFirst({ where: {
    source: 'FLUENT_FORM_IMPORT', sourceFormId: formId, sourceSubmissionId: r.sourceSubmissionId } });
  check(!used, 'Already imported. Check Enrollments before recording another payment.');
  const mapping = await tx.fluentFormMapping.findUnique({ where: { formId },
    include: { optionMappings: { where: { isActive: true } } } });
  check(mapping?.isActive && mapping.optionMappings.length, 'Set up the form and its batch options in Administration → Form Mappings first.');
  check(r.children.length, 'This submission has no learners. Check the registration in WordPress.');
  const options = getSelectedFormOptions(r);
  const batches = new Set(options.map(text => {
    const option = findFluentFormOptionMapping(mapping.optionMappings, text);
    check(option, 'A WordPress date option has no active batch mapping. Review Administration → Form Mappings.');
    return option.batchNumber;
  }));
  if (!options.length) {
    for (const c of r.children) if (c.batchNumber) batches.add(Number(c.batchNumber));
  }
  check(batches.size <= 1, 'This submission covers multiple batches. Review it in Admissions → Find family or registration → WordPress registrations to avoid a partial import.');
  const available = mapping.optionMappings.map(o => o.batchNumber);
  const allowed = batches.size ? available.filter(b => batches.has(b)) : available;
  check(allowed.length, 'Review the batch mapping in Administration → Form Mappings.');
  const phone = clean(r.parentPhone);
  const country = phone.startsWith('+') ? parsePhoneNumberFromString(phone, { extract: false })?.country : undefined;
  const guardian = { firstName: clean(r.parentFirstName), lastName: clean(r.parentLastName), email: clean(r.parentEmail),
    phone, phoneCountryCode: country || clean(r.parentPhoneCountryCode).toUpperCase() || 'NG' };
  const revision = createHash('sha256').update(JSON.stringify([formId, r.sourceSubmissionId, guardian, r.children,
    options, mapping.programId, [...allowed].sort()])).digest('hex');
  return { mapping, guardian, allowed, revision };
}

export async function prepare(tx: Tx, options: FamilyDetail['options'], r?: Registration): Promise<Intake> {
  const prices = await admissionPrices(tx);
  if (!r) return { options, prices };
  const { mapping, allowed, guardian, revision } = await mapped(tx, r);
  return { prices, options: options.filter(o => o.programId === mapping.programId && allowed.includes(o.batch)),
    registration: { formId: r.sourceFormId, submissionId: r.sourceSubmissionId, revision, guardian,
      children: r.children.map(c => ({ firstName: clean(c.firstName), lastName: clean(c.lastName),
        email: clean(c.email), dateOfBirth: registrationBirthday(c.dateOfBirth),
        courseId: clean(c.courseId), courseName: clean(c.courseName) })),
      existing: await contacts(tx, guardian) } };
}

// Always resolve the source document again. Never trust a client-supplied
// submission, family link, course mapping or payment amount.
export async function createIntake(tx: Tx, cmd: IntakeCommand, actorId: string, r?: Registration) {
  check(cmd.confirmed === true && cmd.staging === true && Array.isArray(cmd.children) &&
    cmd.children.length && cmd.children.length <= 30, 'Review the family and learners before enrolling.');
  const origin = r && await mapped(tx, r);
  if (origin) {
    check(cmd.source.revision === origin.revision && cmd.children.length === r.children.length,
      'The registration has changed. Reopen the WordPress result and review it.');
    check(cmd.programId === origin.mapping.programId && origin.allowed.includes(cmd.batch), 'Choose the mapped programme and batch.');
  }
  const selected = cmd.source?.familyId;
  const guardian: NewGuardian = { ...person(cmd.guardian), phone: clean(cmd.guardian.phone),
    phoneCountryCode: clean(cmd.guardian.phoneCountryCode) || 'NG', whatsapp: cmd.guardian.whatsapp };
  if (selected) {
    check(origin && (await contacts(tx, origin.guardian)).some(f => f.id === selected && f.guardian),
      'Choose a family matching the registration contact. Check its primary guardian first.');
  } else {
    requireGuardianPhone(guardian);
    if (origin) check(!(await contacts(tx, origin.guardian)).length, 'Review the existing family on this registration.');
    check(!(await contacts(tx, guardian)).length, 'This contact already belongs to a CMS family. Search by email or phone and use the existing family.');
  }
  const family = await ensurePaidFamily(tx, guardian, selected || null, { recordedById: actorId });
  const primary = family.guardians.find(g => g.isPrimary && g.isActive);
  check(primary && !primary.needsReview, 'Check the primary guardian before enrolling.');
  const students = await tx.student.findMany({ where: { familyId: family.id },
    select: { firstName: true, lastName: true, id: true, dateOfBirth: true } });
  const names = new Set<string>();
  const seats: { studentId: string; courseId: string; priceType: string; priceAmount: number }[] = [];
  for (const [i, input] of cmd.children.entries()) {
    const child = person(input);
    const original = r?.children[i];
    const id = input.existingStudentId;
    const registered = registrationBirthday(original?.dateOfBirth);
    const entered = input.dateOfBirth;
    if (entered != null && entered !== '') {
      check(validBirthday(entered), `Check learner ${i + 1}’s date of birth. Enter a valid date that is not in the future.`);
      check(!registered || entered === registered, 'Check the date of birth against the WordPress registration.');
      check(!id || entered === registered, 'Update an existing learner’s birthday in their student profile.');
    }
    const date = registered || entered;
    check(!names.has(normal(child)), 'Check for a repeated learner before continuing.');
    names.add(normal(child));
    if (id) {
      const linked = students.find(s => s.id === id);
      check(selected && linked && normal(linked) === normal(child) && (!date || !linked.dateOfBirth ||
        linked.dateOfBirth.toISOString().slice(0, 10) === date),
      'Check the learner name and date of birth against the selected family.');
    } else {
      check(!students.some(s => normal(s) === normal(child)), 'This learner already exists. Select the existing learner.');
      if (child.email) check(!await tx.student.findFirst({ where: { email: { equals: child.email, mode: 'insensitive' } } }),
        'A learner already uses this email. Check the family and learner details.');
    }
    const learner = await ensurePaidStudent(tx, family, { ...child, existingStudentId: id || null, dateOfBirth: date || null,
      phone: clean(original?.phone) || null, phoneCountryCode: clean(original?.phoneCountryCode) || null });
    seats.push({ studentId: learner.id, courseId: input.courseId, priceType: input.priceType, priceAmount: input.priceAmount });
  }
  await tx.accessEvent.create({ data: { actorId, targetId: family.id, action: selected ? 'import' : 'create-family',
    reason: 'Staging admissions', before: {}, after: { learners: seats.length } } });
  return { familyId: family.id, guardianId: primary.id, seats, mappingId: origin?.mapping.id, guardian };
}

// Connect the import history to the very same waitlist entries and payment
// records as a direct enrolment. Never run CRM or the paid email workflow.
export async function recordImport(tx: Tx, actorId: string, draft: PrivateEnrolment,
  source: Registration, mappingId: string, guardian: NewGuardian) {
  const rows = await tx.programEnrollment.findMany({ where: { id: { in: draft.seats.map(s => s.enrollmentId) } },
    include: { student: { select: { firstName: true, lastName: true, email: true, phone: true, phoneCountryCode: true, dateOfBirth: true } } } });
  const payment = await tx.confirmedRegistrationImport.create({ data: {
    source: 'FLUENT_FORM_IMPORT', sourceFormId: source.sourceFormId, sourceSubmissionId: source.sourceSubmissionId,
    formMappingId: mappingId, importedById: actorId, familyId: draft.familyId, programId: draft.programId,
    defaultBatch: draft.batch, parentFirstName: guardian.firstName, parentLastName: guardian.lastName,
    parentEmail: guardian.email || null, parentPhone: guardian.phone || null, parentPhoneCountryCode: guardian.phoneCountryCode,
    confirmedAmount: rows.reduce((sum, e) => sum + e.priceAmount, 0),
    paymentProofNote: 'Staging test at CMS price', crmSyncStatus: 'SKIPPED',
    children: { create: rows.map(e => ({ ...e.student, studentId: e.studentId, enrollmentId: e.id, programId: e.programId,
      courseId: draft.seats.find(s => s.enrollmentId === e.id).courseId, batchNumber: e.batchNumber,
      priceType: e.priceType, priceAmount: e.priceAmount })) },
    activityLogs: { create: { action: 'IMPORT_CREATED', actorId, message: 'Imported via staging Admissions' } },
  } });
  const linked = await tx.enrollmentPaymentRecord.updateMany({ where: {
    enrollmentId: { in: rows.map(e => e.id) }, importId: null, confirmedById: actorId },
    data: { source: 'FLUENT_FORM_IMPORT', importId: payment.id } });
  check(linked.count === draft.seats.length, 'Check the existing payment records before importing.');
}
