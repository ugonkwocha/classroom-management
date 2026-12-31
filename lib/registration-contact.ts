import { auditRegistration, ensure, field, registrationView, type Registration, type Tx } from './admission-registration';
import { afterInterval, staffReminders } from './registration-follow-ups';
import { contactChannels, contactOutcomes, reviewOutcomes, defaultPolicy, type Outcome } from './registration-follow-up-types';

type Actor = { userId: string; role: string };
const isAdmin = (actor: Actor) => ['ADMIN', 'SUPERADMIN'].includes(actor.role);
const stale = 'Someone else updated this registration or its settings. Refresh before continuing.';
const limitReason = 'Unsuccessful attempt limit reached';

async function staffName(tx: Tx, actor: Actor) {
  const user = await tx.user.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
  return user ? user.firstName + ' ' + user.lastName : actor.role.replaceAll('_', ' ');
}

export async function setPolicy(tx: Tx, actor: Actor, body: {
  programId: string; intervalHours: number; maxAttempts: number; version: number;
}) {
  ensure(isAdmin(actor), 'Only Admin can change reminder settings.', 403);
  const { intervalHours, maxAttempts, version } = body;
  const programId = field(body.programId, 'programme');
  ensure(Number.isInteger(intervalHours) && intervalHours >= 1 && intervalHours <= 720 &&
    Number.isInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= 30, 'Choose 1–720 hours and 1–30 attempts.', 400);
  const programme = await tx.program.findUnique({ where: { id: programId }, select: { followUpPolicy: true } });
  ensure(programme && (programme.followUpPolicy?.version ?? 0) === version, 'Refresh the programme settings.');
  const previous = programme.followUpPolicy || defaultPolicy;
  const changes = { intervalHours, maxAttempts, version: version + 1 };
  if (!version) {
    const result = await tx.registrationFollowUpPolicy.createMany({ data: [{ programId, ...changes }], skipDuplicates: true });
    ensure(result.count === 1, 'Refresh the programme settings.');
  } else {
    const result = await tx.registrationFollowUpPolicy.updateMany({ where: { programId, version }, data: changes });
    ensure(result.count === 1, 'Refresh the programme settings.');
  }
  // Lowering the limit closes exhausted cases. A later increase must never
  // silently restart them. Dates promised to parents otherwise stay fixed.
  let closed = 0;
  if (maxAttempts < previous.maxAttempts) {
    const where = { programId, closedReason: null, attempts: { gte: maxAttempts }, registration: { revokedAt: null } };
    const affected = await tx.registrationFollowUp.findMany({ where, select: { registrationId: true, attempts: true } });
    if (affected.length) {
      const name = await staffName(tx, actor);
      const now = new Date();
      await tx.registrationFollowUp.updateMany({ where, data: { closedReason: limitReason, nextAt: null } });
      await tx.registrationContactEvent.createMany({ data: affected.map(r => ({
        ...r, programId, staffId: actor.userId, staffName: name, occurredAt: now, outcome: 'Closed',
        closedReason: limitReason, selectionIds: [], note: 'Programme limit changed to ' + maxAttempts + '.',
      })) });
      closed = affected.length;
    }
  }
  await auditRegistration(tx, programId, actor.userId, 'Registration follow-up settings changed', { ...previous }, { ...changes, closed });
  return { closed };
}

type ContactInput = {
  programId: string; revision: number; version: number; outcome: Outcome; note?: string; channel?: string;
  occurredAt?: string; nextAt?: string; selectionIds?: string[]; permission?: boolean;
};

function timestamp(raw: string) {
  const value = new Date(raw);
  ensure(typeof raw === 'string' && Number.isFinite(value.getTime()) && value.toISOString() === raw, 'Check the date and time.', 400);
  return value;
}

export async function recordContact(tx: Tx, actor: Actor, row: Registration, body: ContactInput) {
  const { programId, outcome } = body;
  ensure(!row.revokedAt && row.revision === body.revision, stale);
  ensure([...contactOutcomes, ...reviewOutcomes].includes(outcome), 'Choose a contact outcome.', 400);
  const release = outcome === 'Return to unpaid';
  const report = outcome === 'Transfer reported';
  const reopen = outcome === 'Reopened';
  const stop = outcome === 'Stop contact';
  const manualClose = outcome === 'Closed';
  ensure(!release || isAdmin(actor), 'Only Admin may return a transfer to unpaid.', 403);
  const view = await registrationView(tx, row);
  const { reminders, restricted } = await staffReminders(tx, row, view);
  const group = reminders.find(g => g.policy.programId === programId);
  ensure(group && group.policy.version === body.version, stale);
  ensure(!restricted || stop, 'Review the guardian and learners in Families first.');
  const note = body.note ? field(typeof body.note === 'string' ? body.note.replace(/[\r\n]+/g, ' ') : body.note, 'the staff note', 500) : null;
  if (manualClose || reopen || release) ensure(note, 'Add the reason to the staff note.', 400);
  if (reopen) {
    ensure(group.closedReason && group.unpaid.length && body.permission === true, 'Confirm the parent asked to resume follow-ups.');
  } else if (!report && !release && !stop) {
    ensure(group.nextAt, 'There are no open, unpaid choices to follow up.');
  }
  const contact = !manualClose && !reopen && !release;
  const channel = contact ? field(body.channel, 'contact channel', 30) : null;
  ensure(!contact || contactChannels.some(c => c === channel), 'Choose a contact channel.', 400);
  const now = new Date();
  const occurredAt = contact && body.occurredAt ? timestamp(body.occurredAt) : now;
  const last = group.lastContact?.occurredAt || row.createdAt.toISOString();
  ensure(occurredAt <= now && occurredAt.getTime() >= Math.floor(Date.parse(last) / 60000) * 60000,
    'Use a contact time between the last contact or registration and now.', 400);
  const scheduled = outcome === 'Payment promised' || outcome === 'Call back';
  const requested = body.nextAt ? timestamp(body.nextAt) : null;
  ensure(!scheduled || requested, 'Schedule the agreed follow-up time.', 400);
  ensure(!requested || requested > now, 'Choose a future follow-up time.', 400);
  // An interim contact must not replace a future appointment with the
  // programme interval. Once it falls due, use the interval again.
  const existing = group.hasCustomDate && group.nextAt ? new Date(group.nextAt) : null;
  const nextAt = requested || (existing && existing > now ? existing : null);
  const failed = outcome === 'No response' || outcome === 'Unreachable';
  const payment = report || release;
  const preserveAttempts = payment || stop || manualClose || outcome === 'Message sent';
  const attempts = failed ? group.attempts + 1 : preserveAttempts ? group.attempts : 0;
  const closedReason = stop ? 'Parent requested no contact' : manualClose ? note :
    outcome === 'No longer interested' ? outcome : payment ? group.closedReason :
      attempts >= group.policy.maxAttempts ? limitReason : null;
  const selectionIds = payment ? body.selectionIds : group.unpaid;
  if (payment) {
    const allowed = release ? group.reported : group.unpaid;
    ensure(Array.isArray(selectionIds) && selectionIds.length && new Set(selectionIds).size === selectionIds.length &&
      selectionIds.every(id => allowed.includes(id)), 'Choose only eligible items for this transfer.');
  }
  // Take the same optimistic lock as a parent edit, purchase match or revocation.
  const lock = await tx.admissionRegistration.updateMany({
    where: { id: row.id, revision: body.revision, revokedAt: null }, data: { revision: { increment: 1 } },
  });
  ensure(lock.count === 1, stale);
  if (stop) {
    await tx.registrationContactStop.upsert({ where: { email: row.email },
      create: { email: row.email, stoppedAt: now }, update: { stoppedAt: now } });
  }
  if (payment) {
    const changed = await tx.registrationSelection.updateMany({ where: {
      id: { in: selectionIds }, learner: { registrationId: row.id }, enrollmentId: null,
      reportedAt: release ? { not: null } : null,
    }, data: { reportedAt: release ? null : now } });
    ensure(changed.count === selectionIds.length, stale);
    await auditRegistration(tx, row.id, actor.userId, outcome, {}, { selectionIds });
  }
  // A report pauses only the named items. Keep the other siblings' schedule.
  const update = payment ? {} : {
    attempts, anchorAt: occurredAt, nextAt: closedReason ? null : nextAt, closedReason,
    ...(reopen && { resumedAt: now }),
  };
  const key = { registrationId: row.id, programId };
  const state = await tx.registrationFollowUp.upsert({ where: { registrationId_programId: key },
    create: { ...key, ...update }, update });
  const remains = release || (report ? group.unpaid.length > selectionIds.length : group.unpaid.length > 0);
  const scheduledAt = !closedReason && remains ?
    state.nextAt || afterInterval(state.anchorAt || row.createdAt, group.policy.intervalHours) : null;
  await tx.registrationContactEvent.create({ data: {
    ...key, staffId: actor.userId, staffName: await staffName(tx, actor), channel, outcome, occurredAt, note,
    selectionIds, attempts, closedReason, nextAt: scheduledAt,
  } });
  return { id: row.id, closedReason, nextAt: scheduledAt };
}
