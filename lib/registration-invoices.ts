import type { PrivatePayment } from './zoho-admissions';
import type { InvoiceHint } from './zoho-invoice-trial';
import type { RegistrationPayment } from './registration-types';
import { supportedInvoice } from './admission-pricing';
import { admissionPrices } from './admission-purchase';
import { attachPurchase, directoryContact, registrationOffers, registrationView, type Registration, type Tx } from './admission-registration';
import { registrationRecord } from './registration-access';
import { details, enrol, invoiceEventId } from './zoho-cms-admissions';
import { check, nameOf, registrationScore } from './zoho-matching';
import { ensurePaidFamily, ensurePaidStudent } from './paid-registration-utils';
import { guardianPhoneMatch } from './guardian-phone';
import { phoneKey } from './phone-number';
import type { Prisma } from '@prisma/client';

type Request = Pick<RegistrationPayment, 'registrationId' | 'revision' | 'number'>;
const normal = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const refresh = 'This registration changed. Refresh it and check the children and classes again.';

async function currentRegistration(tx: Tx, input: Request) {
  const row = await registrationRecord(tx, input.registrationId);
  check(!row.isExample, 'Example families cannot use paid invoices. Use a new registration for a real payment.');
  check(!row.revokedAt && row.revision === input.revision, refresh);
  check(input.number == null || (typeof input.number === 'string' && input.number.trim().length <= 100),
    'Enter the exact invoice number.');
  return row;
}

// A suggestion is never a payment decision. An exact invoice number from the
// receipt also works when the payer and the registered parent have different names.
function candidates(rows: PrivatePayment[], row: Registration, hints: Map<string, InvoiceHint> | undefined, number?: string) {
  const exact = number?.trim().toLowerCase();
  const previous = new Set(row.familyId && hints ? rows.flatMap(r =>
    r.enrolment?.familyId === row.familyId && r.enrolment.seats[0]?.enrollmentId && hints.get(r.id)?.customer
      ? [hints.get(r.id).customer] : []) : []);
  const matches = rows.flatMap(invoice => {
    if (invoice.enrolment) return [];
    if (exact) return invoice.number?.trim().toLowerCase() === exact ? [{ invoice, rank: 6, reason: 'Invoice number' }] : [];
    const hint = hints?.get(invoice.id);
    const { rank, reason } = previous.has(hint?.customer) ? { rank: 5, reason: 'Previous family payment' } :
      registrationScore(row, invoice.payer, hint);
    return rank ? [{ invoice, rank, reason }] : [];
  });
  if (exact) check(matches.length <= 1, 'Multiple invoices have this number. Ask Admin to check the payment.');
  return matches.sort((a, b) => b.rank - a.rank || (b.invoice.paymentDate || '').localeCompare(a.invoice.paymentDate || ''));
}

export async function registrationMatches(tx: Tx, rows: PrivatePayment[], hints: Map<string, InvoiceHint> | undefined,
  input: Request) {
  const row = await currentRegistration(tx, input);
  const shortlist = candidates(rows, row, hints, input.number);
  const eligible = shortlist.filter(m => supportedInvoice(m.invoice));
  const used = eligible.length ? new Set((await tx.accessEvent.findMany({
    where: { id: { in: eligible.map(m => invoiceEventId(m.invoice)) } }, select: { id: true },
  })).map(e => e.id)) : new Set<string>();
  const available = eligible.filter(m => !used.has(invoiceEventId(m.invoice)));
  const invoices = available.slice(0, 6).map(({ invoice: i, reason }) => ({
    caseKey: i.caseKey, number: i.number, payer: i.payer, paymentDate: i.paymentDate, total: i.total, reason,
  }));
  const notice = available.length > invoices.length ? 'Showing six possible matches. Use the invoice number to narrow the list.' :
    !invoices.length && used.size ? 'This payment has already been used. Check Enrollments.' :
    !invoices.length && shortlist.length ? 'Only payments in whole naira can be used. Ask Admin to check this invoice.' : undefined;
  return { invoices, notice, prices: invoices.length ? await admissionPrices(tx) : [] };
}

async function resolveFamily(tx: Tx, row: Registration, actorId: string) {
  const guardian = await directoryContact(tx, row.email);
  const review = 'The family details have changed or match another household. Check the primary guardian in Families first.';
  if (row.guardianId || row.familyId) {
    check(guardian && guardian.id === row.guardianId && guardian.family.id === row.familyId &&
      phoneKey(guardian.phone, guardian.phoneCountryCode) === phoneKey(row.phone, row.country) &&
      normal(nameOf(guardian)) === normal(row.guardianName) &&
      row.learners.every(l => !l.studentId || guardian.family.students.some(s => s.id === l.studentId)), review);
    return { id: guardian.family.id, guardianId: guardian.id, students: guardian.family.students };
  }
  check(!guardian && row.learners.every(l => !l.studentId), review);
  check(!await tx.parentGuardian.findFirst({ where: { OR: [guardianPhoneMatch(row.phone, row.country),
    { whatsapp: { is: { number: row.phone } } }] }, select: { id: true } }), review);
  const names = row.guardianName.trim().split(/\s+/);
  check(names.length >= 2, 'Check the parent’s first and last names with Admin before creating a family.');
  const family = await ensurePaidFamily(tx, { firstName: names.slice(0, -1).join(' '), lastName: names.at(-1),
    email: row.email, phone: row.phone, phoneCountryCode: row.country }, null, { recordedById: actorId });
  const guardianId = family.guardians[0].id as string;
  // Copy the original staff-recorded consent, including its author and date.
  if (row.whatsapp) {
    const pref = row.whatsapp as unknown as Omit<Prisma.GuardianWhatsAppPreferenceUncheckedCreateInput, 'guardianId'>;
    await tx.guardianWhatsAppPreference.create({ data: { ...pref, guardianId } });
  }
  return { id: family.id as string, guardianId, students: [] as NonNullable<typeof guardian>['family']['students'] };
}

// The caller saves the encrypted queue inside this same serializable transaction.
// Use persisted learners and approved offers only, never client-supplied family or course IDs.
export async function enrolRegistration(tx: Tx, rows: PrivatePayment[], hints: Map<string, InvoiceHint> | undefined,
  input: RegistrationPayment, actorId: string) {
  const row = await currentRegistration(tx, input);
  const payment = candidates(rows, row, hints, input.number).find(m => m.invoice.caseKey === input.caseKey)?.invoice;
  check(payment && supportedInvoice(payment), 'This paid invoice is no longer available. Refresh and review the payment.');
  check(input.confirmed === true && Array.isArray(input.selections) && input.selections.length > 0 &&
    input.selections.length <= 480 && new Set(input.selections.map(s => s?.id)).size === input.selections.length,
    'Check the payment proof and select each child and batch only once.');
  const view = await registrationView(tx, row);
  const choices = row.learners.flatMap(learner => learner.selections.map(item => ({ learner, item })));
  const picked = input.selections.map(pick => {
    const choice = choices.find(c => c.item.id === pick?.id);
    const status = view.items.find(i => i.id === pick?.id)?.status;
    check(choice && !choice.item.enrollmentId && (status === 'Unpaid' || status === 'Payment reported'), refresh);
    return { ...choice, pick };
  });
  const offers = await registrationOffers(tx, picked.flatMap(({ item }) =>
    (item.approvedOffers as unknown as { id: string }[]).map(o => o.id)));
  for (const { item } of picked) {
    const approved = item.approvedOffers as unknown as { id: string }[];
    check(offers.some(o => approved.some(a => a.id === o.id) && o.programId === item.programId &&
      o.courseId === item.courseId && o.batch === item.batch && o.time === item.preferredTime),
    'A selected class or time is no longer available. Ask Admin to review the registration.');
  }
  const family = await resolveFamily(tx, row, actorId);
  const ids = new Map<string, string>();
  const seats = [];
  for (const { learner, item, pick } of picked) {
    if (!ids.has(learner.id)) {
      const existing = family.students.filter(s => normal(nameOf(s)) === normal(nameOf(learner)));
      check(learner.studentId ? existing.length === 1 && existing[0].id === learner.studentId : !existing.length,
        'Check the existing learner in Families before enrolling.');
      const student = await ensurePaidStudent(tx, family, { firstName: learner.firstName, lastName: learner.lastName,
        existingStudentId: learner.studentId, dateOfBirth: learner.dateOfBirth?.toISOString() });
      ids.set(learner.id, student.id);
    }
    seats.push({ studentId: ids.get(learner.id), courseId: item.courseId, priceType: pick.priceType, priceAmount: pick.priceAmount });
  }
  const current = await details(tx, family.id, payment);
  check(!current.warning && current.guardianId === family.guardianId, 'Review the family in the CMS before enrolling.');
  const options = picked.map(({ item }) => {
    const option = current.options.find(o => o.programId === item.programId && o.batch === item.batch);
    check(option, 'This batch is no longer available. Review the registration.');
    return option;
  });
  const first = options[0];
  const reference = await enrol(tx, payment, { kind: 'enrol', staging: true, confirmed: true, familyId: family.id,
    guardianId: family.guardianId, programId: first.programId, batch: first.batch, seats }, current, first, actorId, options);
  await attachPurchase(tx, row, actorId, reference);
  return { reference };
}
