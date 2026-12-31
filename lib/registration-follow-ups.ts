import { Prisma } from '@prisma/client';
import {
  ensure, registrationViews, type RegistrationSource, type Tx, type Registration,
} from './admission-registration';
import { nextAction } from './registration-guidance';
import { parseContactNumber } from './phone-number';
import { whatsappSelect, type WhatsAppPreference } from './whatsapp';
import {
  defaultPolicy, queueLabels, type Policy, type QueueFilter, type QueueRow, type RegistrationQueue,
  type Reminder, type StaffReminders,
} from './registration-follow-up-types';
import type { RegistrationView } from './registration-types';

const queueSelect = {
  id: true, guardianName: true, email: true, phone: true, guardianId: true, familyId: true, revision: true,
  createdAt: true, revokedAt: true, lastSentAt: true, verifiedAt: true,
  learners: { select: { studentId: true, firstName: true, lastName: true, selections: true } },
} satisfies Prisma.AdmissionRegistrationSelect;
type Source = RegistrationSource & Prisma.AdmissionRegistrationGetPayload<{ select: typeof queueSelect }>;
export const afterInterval = (date: Date, hours: number) => new Date(date.getTime() + hours * 3600000);

async function programmes(tx: Tx) {
  const rows = await tx.program.findMany({
    select: { id: true, name: true, year: true, followUpPolicy: true }, orderBy: [{ year: 'desc' }, { name: 'asc' }],
  });
  return rows.map(p => ({ ...defaultPolicy, ...p.followUpPolicy, programId: p.id, name: p.name + ' · ' + p.year }));
}

// No scheduled jobs or copied payment status. Derive reminders from the same
// live selections as the parent screen, grouping siblings and batches once.
async function loadReminders(tx: Tx, rows: Source[], views: RegistrationView[], policies: Policy[], detail: boolean) {
  const now = Date.now();
  const [tracking, stops, guardians] = await Promise.all([
    tx.registrationFollowUp.findMany({
      where: { registrationId: { in: rows.map(r => r.id) } },
      include: { events: {
        ...(!detail && { where: { channel: { not: null } }, take: 1 }),
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        select: { id: true, staffName: true, outcome: true, channel: true, occurredAt: true, recordedAt: true,
          attempts: true, nextAt: true, closedReason: true, note: detail, selectionIds: detail },
      } },
    }),
    tx.registrationContactStop.findMany({ where: { email: { in: rows.map(r => r.email) } } }),
    tx.parentGuardian.findMany({
      where: { id: { in: rows.flatMap(r => r.guardianId ? [r.guardianId] : []) }, isPrimary: true,
        isActive: true, needsReview: false, family: { isArchived: false } },
      select: { id: true, email: true, phone: true, phoneCountryCode: true, familyId: true, whatsapp: { select: whatsappSelect },
        family: { select: { students: { select: { id: true } } } } },
    }),
  ]);
  const policiesById = new Map(policies.map(p => [p.programId, p]));
  const stoppedByEmail = new Map(stops.map(s => [s.email, s.stoppedAt]));
  const guardiansById = new Map(guardians.map(g => [g.id, g]));
  const stateById = new Map(tracking.map(s => [s.registrationId + '/' + s.programId, s]));
  return rows.map((row, index): StaffReminders => {
    const g = guardiansById.get(row.guardianId);
    const restricted = !!row.guardianId && (!g || g.familyId !== row.familyId || g.email?.trim().toLowerCase() !== row.email ||
      parseContactNumber(g.phone, g.phoneCountryCode)?.number !== row.phone ||
      row.learners.some(l => l.studentId && !g.family.students.some(s => s.id === l.studentId)));
    const pref = g ? g.whatsapp : (row as Registration).whatsapp as unknown as WhatsAppPreference;
    const whatsappNumber = detail && !restricted && pref?.consentedAt && /^\+[1-9]\d{6,14}$/.test(pref.number) &&
      (!pref.sameAsPhone || pref.number === row.phone) ? pref.number : undefined;
    const selections = row.learners.flatMap(l => l.selections);
    const byId = new Map(views[index].items.map(i => [i.id, i]));
    const reminders = [...new Set(selections.map(s => s.programId))].map((programId): Reminder => {
      const choices = selections.filter(s => s.programId === programId);
      const policy = policiesById.get(programId) || { ...defaultPolicy, programId, name: choices[0].programName };
      const ids = (status: string) => choices.filter(s => byId.get(s.id)?.status === status).map(s => s.id);
      const unpaid = ids('Unpaid');
      const reported = ids('Payment reported');
      const review = ids('Check with Admissions');
      const state = stateById.get(row.id + '/' + programId);
      const stop = stoppedByEmail.get(row.email);
      const stopped = !!stop && (!state?.resumedAt || state.resumedAt <= stop);
      const closedReason = row.revokedAt ? 'Registration access ended' : stopped ? 'Parent requested no contact' : state?.closedReason || null;
      const next = !closedReason && !restricted && unpaid.length ?
        state?.nextAt || afterInterval(state?.anchorAt || row.createdAt, policy.intervalHours) : null;
      const history = (state?.events || []).map(e => ({
        ...e, occurredAt: e.occurredAt.toISOString(), recordedAt: e.recordedAt.toISOString(), nextAt: e.nextAt?.toISOString(),
      }));
      return { policy, unpaid, reported, review, closedReason, stopped, attempts: state?.attempts ?? 0,
        lastContact: history.find(e => !!e.channel), history: detail ? history : [],
        nextAt: next?.toISOString() || null, due: !!next && next.getTime() <= now,
        hasCustomDate: !!next && !!state?.nextAt };
    });
    return { reminders, restricted, whatsappNumber };
  });
}

export async function staffReminders(tx: Tx, row: Registration, view: RegistrationView) {
  return (await loadReminders(tx, [row], [view], await programmes(tx), true))[0];
}

function queueRow(row: Source, { reminders, restricted }: StaffReminders, programId: string): QueueRow {
  const groups = reminders.filter(r => !programId || r.policy.programId === programId);
  const reported = groups.reduce((count, r) => count + r.reported.length, 0);
  const unpaid = groups.reduce((count, r) => count + r.unpaid.length, 0);
  const flags: QueueFilter[] = ['all'];
  if (groups.some(r => r.due)) flags.push('due');
  if (groups.some(r => r.nextAt && !r.due)) flags.push('scheduled');
  if (!row.revokedAt && (reported || restricted || groups.some(r => r.review.length))) flags.push('review');
  if (row.revokedAt || groups.some(r => r.closedReason && r.unpaid.length)) flags.push('closed');
  if (flags.length === 1) flags.push('paid');
  const lastContact = groups.flatMap(g => g.lastContact ? [g.lastContact] : [])
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
  const first = groups.filter(g => g.nextAt).sort((a,b) => a.nextAt.localeCompare(b.nextAt))[0] ||
    groups.find(g => g.review.length || g.reported.length) || groups.find(g => g.closedReason && g.unpaid.length) || groups[0];
  return { nextAction: first ? nextAction(first, !!row.revokedAt, restricted).title : 'Check the registration',
    id: row.id, name: row.guardianName, learners: row.learners.length, createdAt: row.createdAt.toISOString(),
    state: row.revokedAt ? 'Access closed' : row.guardianId ? 'Returning family' : row.verifiedAt ? 'Email verified' :
      row.lastSentAt ? 'Link sent' : 'Saved',
    programmes: groups.map(g => g.policy.name), flags, reported, unpaid, restricted, lastContact,
    nextAt: groups.flatMap(g => g.nextAt ? [g.nextAt] : []).sort()[0] || null,
    reason: groups.find(g => g.closedReason && g.unpaid.length)?.closedReason };
}

export async function registrationQueue(tx: Tx, { offset = 0, filter = 'all', programId = '', query = '' }: {
  offset?: number; filter?: QueueFilter; programId?: string; query?: string;
}): Promise<RegistrationQueue> {
  ensure(Number.isSafeInteger(offset) && offset >= 0 && offset < 100000 && typeof filter === 'string' &&
    Object.hasOwn(queueLabels, filter) && typeof query === 'string' && query.length <= 100 &&
    typeof programId === 'string' && programId.length <= 100, 'Check the queue filters.', 400);
  const policies = await programmes(tx);
  const counts = { all: 0, due: 0, scheduled: 0, review: 0, closed: 0, paid: 0 };
  const result: QueueRow[] = [];
  const words = query.trim().split(/\s+/).filter(Boolean);
  const phone = /^[+0-9 ().-]+$/.test(query) ? query.replace(/\D/g, '').replace(/^0/, '') : '';
  const where: Prisma.AdmissionRegistrationWhereInput = {
    archivedAt: null,
    ...(programId && { learners: { some: { selections: { some: { programId } } } } }),
    AND: (phone ? [phone] : words).map(word => {
      const search = { contains: word.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
      return { OR: [{ guardianName: search }, { email: search }, { phone: search },
        { learners: { some: { OR: [{ firstName: search }, { lastName: search }] } } }] };
    }),
  };
  // Page the input to bound live checks. Filter before paginating the results
  // so an overdue family cannot be hidden behind twenty newer submissions.
  let cursor: string | undefined;
  for (;;) {
    const rows = await tx.admissionRegistration.findMany({ select: queueSelect, where, orderBy: { id: 'asc' },
      take: 100, ...(cursor && { cursor: { id: cursor }, skip: 1 }) });
    if (!rows.length) break;
    const cases = await loadReminders(tx, rows, await registrationViews(tx, rows), policies, false);
    rows.forEach((row, i) => {
      const item = queueRow(row, cases[i], programId);
      for (const flag of item.flags) counts[flag]++;
      if (item.flags.includes(filter)) result.push(item);
    });
    if (rows.length < 100) break;
    cursor = rows[rows.length - 1].id;
  }
  const rank = (r: QueueRow) => r.flags.includes('due') ? 0 : r.flags.includes('review') ? 1 : r.nextAt ? 2 : 3;
  result.sort((a,b) => rank(a) - rank(b) || (a.nextAt || '~').localeCompare(b.nextAt || '~') ||
    b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return { rows: result.slice(offset, offset + 20), more: result.length > offset + 20, programmes: policies, counts };
}
