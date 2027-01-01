import type { Prisma } from '@prisma/client';
import { ReviewError } from './admissions-review';
import { phoneKey } from './phone-number';
import { phoneVariants } from './guardian-phone';
import prisma from './prisma';
import { resolveExternalRegistrationLookup } from './returning-customer-search';
import { searchExternalRegistrations, type ExternalRegistrationResult } from './wordpress-registrations';
import type { InvoiceHint } from './zoho-invoice-trial';
import type { PrivatePayment, RegistrationMatch, RegistrationRef, SuggestionSet } from './zoho-admissions';

export function check(value: unknown, error: string): asserts value {
  if (!value) throw new ReviewError(error);
}
export const nameOf = (person: { firstName: string; lastName: string }) =>
  [person.firstName, person.lastName].filter(Boolean).join(' ').trim();
const words = (name: string) => [...new Set((name || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])]
  .filter(w => !['mr', 'mrs', 'miss', 'ms', 'dr', 'prof'].includes(w)).slice(0, 6);
const reasons = ['', 'Similar name', 'Same name', 'Same phone', 'Same email', 'Previous enrolment for this Zoho customer'];
function score(name: string, email: string, phones: string[], payer: string[], hint?: InvoiceHint) {
  if (hint?.email && hint.email === email?.trim().toLowerCase()) return 4;
  if (hint?.phone && phoneVariants(hint.phone).some(p => p.length >= 7 && phones.includes(p))) return 3;
  if (!payer.length) return 0;
  const tokens = words(name);
  const common = payer.filter(w => tokens.includes(w));
  if (common.length >= 2 && common.length === payer.length && common.length === tokens.length) return 2;
  // Two names in common, or one exact name and another with a shared prefix.
  const partial = payer.some(w => !common.includes(w) && w.length >= 3 &&
    tokens.some(t => !common.includes(t) && t.startsWith(w.slice(0, 3))));
  return common.length >= 2 || (common.length && (partial || payer.length === 1 && payer[0].length >= 4)) ? 1 : 0;
}

export function registrationScore(contact: { guardianName: string; email: string; phone: string; country: string },
  payer: string, hint?: InvoiceHint) {
  const rank = score(contact.guardianName, contact.email, phoneVariants(contact.phone, contact.country),
    payer === 'No customer name' ? [] : words(payer), hint);
  return { rank, reason: reasons[rank] };
}

export function validateSource(source: RegistrationRef) {
  for (const id of [source?.formId, source?.submissionId]) {
    check(typeof id === 'string' && /^[1-9]\d{0,29}$/.test(id), 'Select a valid WordPress submission.');
  }
}
export async function wordpress(params: Parameters<typeof searchExternalRegistrations>[0]) {
  try {
    const data = await searchExternalRegistrations({ ...params, signal: AbortSignal.timeout(params.recentFormIds ? 4500 : 12000) });
    return data.filter(r => r && Array.isArray(r.children)).map(r => ({ ...r,
      sourceFormId: String(r.sourceFormId), sourceSubmissionId: String(r.sourceSubmissionId) }));
  } catch {
    throw new ReviewError('WordPress search is unavailable. Retry or check the staging connection.');
  }
}

export async function readRegistration(source: RegistrationRef) {
  validateSource(source);
  const results = (await wordpress({ submissionId: source.submissionId, formId: source.formId }))
    .filter(r => r.sourceSubmissionId === source.submissionId && r.sourceFormId === source.formId);
  check(results.length === 1, 'Registration changed or unavailable. Search WordPress again.');
  return results[0];
}

async function summaries(results: ExternalRegistrationResult[]) {
  const rows = results.slice(0, 20);
  if (!rows.length) return [];
  const [mappings, imported] = await Promise.all([
    prisma.fluentFormMapping.findMany({ where: { formId: { in: rows.map(r => r.sourceFormId) }, isActive: true },
      select: { formId: true, formName: true } }),
    prisma.confirmedRegistrationImport.findMany({ where: { source: 'FLUENT_FORM_IMPORT',
      OR: rows.map(({ sourceFormId, sourceSubmissionId }) => ({ sourceFormId, sourceSubmissionId })) },
      select: { sourceFormId: true, sourceSubmissionId: true } }),
  ]);
  return rows.map((r): RegistrationMatch => {
    const mapping = mappings.find(m => m.formId === r.sourceFormId);
    const used = imported.some(i => i.sourceFormId === r.sourceFormId && i.sourceSubmissionId === r.sourceSubmissionId);
    return { formId: r.sourceFormId, submissionId: r.sourceSubmissionId, form: mapping?.formName || 'Form ' + r.sourceFormId,
      name: [r.parentFirstName, r.parentLastName].filter(Boolean).join(' '), date: String(r.submittedAt || '').slice(0, 10),
      ending: String(r.parentPhone || '').replace(/\D/g, '').slice(-4),
      learners: r.children.map(nameOf), blocked: used ? 'Already imported. Check Enrollments.' :
        !mapping ? 'Set up this form in Administration → Form Mappings first.' : undefined };
  });
}

export async function searchWordPress(query: string, submission: boolean) {
  const value = typeof query === 'string' ? query.trim() : '';
  check(submission ? /^[1-9]\d{0,29}$/.test(value) : value.length >= 3 && value.length <= 100,
    'Enter a submission ID or at least three characters of a name or contact.');
  const results = await wordpress(resolveExternalRegistrationLookup(value, submission ? 'submission' : 'contact'));
  return summaries(submission ? results.filter(r => r.sourceSubmissionId === value) : results);
}

// Run one bounded directory query for the visible invoices. Match recent
// WordPress submissions locally so no test-business payer goes to WordPress.
export async function suggest(rows: PrivatePayment[], keys: string[], hints = new Map<string, InvoiceHint>()) {
  check(Array.isArray(keys) && keys.length && keys.length <= 25, 'Refresh the invoice list.');
  const cases = rows.filter(r => keys.includes(r.caseKey) && !r.enrolment);
  check(cases.length === keys.length, 'The invoice list changed. Reopen Admissions.');
  const profiles = cases.map(row => {
    const hint = hints.get(row.id);
    const payer = row.payer === 'No customer name' ? [] : words(row.payer);
    const previous = hint?.customer ? rows.filter(r => r.enrolment?.seats[0]?.enrollmentId &&
      hints.get(r.id)?.customer === hint.customer).map(r => r.enrolment.familyId) : [];
    return { row, hint, payer, previous };
  });
  const OR: Prisma.ParentGuardianWhereInput[] = [];
  for (const { hint, payer, previous } of profiles) {
    if (previous.length) OR.push({ familyId: { in: previous } });
    if (hint?.email) OR.push({ emailNormalized: hint.email });
    if (hint?.phone) {
      const numbers = phoneVariants(hint.phone).filter(p => p.length >= 7);
      OR.push({ phoneNormalized: { in: numbers } }, { whatsapp: { is: { number: { in: numbers.map(n => '+' + n) } } } });
    }
    for (const token of payer.filter(t => t.length >= 2)) {
      const contains = { contains: token, mode: 'insensitive' as const };
      OR.push({ firstName: contains }, { lastName: contains });
    }
  }
  const families = OR.length ? await prisma.family.findMany({
    where: { isArchived: false, guardians: { some: { isActive: true, OR } } },
    select: { id: true, displayName: true, guardians: { where: { isActive: true }, select: {
      firstName: true, lastName: true, emailNormalized: true, phoneNormalized: true, isPrimary: true,
      whatsapp: { select: { number: true } },
    } } }, orderBy: { updatedAt: 'desc' }, take: 300,
  }) : [];
  const forms = await prisma.fluentFormMapping.findMany({ where: { isActive: true }, select: { formId: true } });
  let registrations: ExternalRegistrationResult[] = [];
  let notice = '';
  if (forms.length) {
    try { registrations = await wordpress({ recentFormIds: forms.map(f => f.formId) }); }
    catch { notice = 'Recent WordPress submissions could not be checked. Try a direct search.'; }
  } else notice = 'No active WordPress form mappings. Configure one in Administration → Form Mappings before importing.';
  const cards = await summaries(registrations);
  const results: Record<string, SuggestionSet> = {};
  for (const { row, payer, hint, previous } of profiles) {
    const matches = families.map(f => {
      const ranked = f.guardians.map(g => ({ guardian: g, rank: score(nameOf(g), g.emailNormalized,
        [g.phoneNormalized, g.whatsapp?.number?.replace(/^\+/, '')], payer, hint) })).sort((a, b) => b.rank - a.rank);
      const rank = previous.includes(f.id) ? 5 : ranked[0].rank;
      const g = rank === 5 ? f.guardians.find(g => g.isPrimary) ?? ranked[0].guardian : ranked[0].guardian;
      return { rank, match: { id: f.id, name: f.displayName, guardian: nameOf(g),
        ending: g.phoneNormalized?.slice(-4) || '', reason: reasons[rank] } };
    }).filter(x => x.rank).sort((a, b) => b.rank - a.rank).slice(0, 5).map(x => x.match);
    const matchingForms = cards.flatMap((card, i) => {
      const r = registrations[i];
      const rank = score(card.name, r.parentEmail, [phoneKey(r.parentPhone, r.parentPhoneCountryCode || 'NG')], payer, hint);
      return rank ? [{ ...card, reason: reasons[rank] }] : [];
    });
    results[row.caseKey] = { families: matches, registrations: matchingForms, notice };
  }
  return results;
}
