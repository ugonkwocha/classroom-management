import type { EmailLogStatus } from '@prisma/client';
import prisma from './prisma';
import type { InvoicePlacement, PrivateEnrolment } from './zoho-admissions';
import type { TrialView, ConfirmationView } from './zoho-invoice-trial';
import { nameOf } from './zoho-matching';

// Newest first. A successful resend resolves only that recipient's warning.
export function assignmentEmail(entries: { recipientEmail: string; status: EmailLogStatus }[]) {
  const recipients = new Map<string, EmailLogStatus>();
  for (const entry of entries) {
    const address = entry.recipientEmail.trim().toLowerCase();
    if (!recipients.has(address)) recipients.set(address, entry.status);
  }
  const statuses = [...recipients.values()];
  if (!statuses.length) return { email: 'No email recorded. Check Email Logs before sending.', emailIssue: true };
  if (statuses.includes('FAILED') || statuses.includes('BOUNCED')) {
    return { email: 'Email needs attention. Check Email Logs.', emailIssue: true };
  }
  return { email: statuses.includes('QUEUED') ? 'Email queued.' :
    statuses.every(s => s === 'DELIVERED') ? 'Class email delivered.' : 'Class email sent.' };
}

// Only project the exact linked enrolments. Never mutate the session, persist
// directory data, or look up an unrelated learner by a payer's name.
export async function invoiceView(view: TrialView | ConfirmationView | null) {
  if (view?.stage !== 'watching') return view;
  const ids = view.rows.flatMap(row => row.enrolment?.seats.map(s => s.enrollmentId).filter(Boolean) ?? []);
  if (!ids.length) return view;
  const [enrolments, events, logs] = await prisma.$transaction([
    prisma.programEnrollment.findMany({ where: { id: { in: ids } }, select: {
      id: true, studentId: true, programId: true, batchNumber: true, originalBatchNumber: true, placementChangedAt: true, status: true, updatedAt: true, classId: true,
      paymentRecords: { where: { admissionPaymentId: { not: null } },
        select: { admissionPayment: { select: { purchaseId: true } } } },
      program: { select: { name: true, year: true } },
      class: { select: { name: true, schedule: true, course: { select: { name: true } } } },
      student: { select: { firstName: true, lastName: true, familyId: true, family: { select: {
        isArchived: true, guardians: { where: { isActive: true, isPrimary: true },
          select: { id: true, firstName: true, lastName: true } },
      } } } },
    } }),
    prisma.accessEvent.findMany({ where: { action: 'place', targetId: { in: ids } },
      select: { targetId: true, createdAt: true, after: true, before: true }, orderBy: { createdAt: 'desc' } }),
    prisma.emailLog.findMany({ where: { eventType: 'CLASS_ASSIGNMENT', enrollmentId: { in: ids } },
      select: { enrollmentId: true, classId: true, recipientEmail: true, status: true, createdAt: true },
      orderBy: { createdAt: 'desc' } }),
  ], { isolationLevel: 'RepeatableRead' });
  const byId = new Map(enrolments.map(e => [e.id, e]));
  const placements = new Map<string, Date>();
  // A transfer updates delivery and class details, but it is not a new
  // admission. Trace consecutive transfers back to the last actual placement.
  const origins = new Map(enrolments.map(e => [e.id, e.classId]));
  for (const event of events) {
    const id = event.targetId;
    const after = event.after as { classId?: string; action?: string };
    if (placements.has(id) || after?.classId !== origins.get(id)) continue;
    const prior = (event.before as { classId?: string })?.classId;
    if (after.action === 'transfer' && prior) origins.set(id, prior);
    else placements.set(id, event.createdAt);
  }
  const oldestNotice = new Map<string, Date>();
  const messages = new Map<string, typeof logs>();
  for (const log of logs) {
    if (origins.get(log.enrollmentId) === log.classId) oldestNotice.set(log.enrollmentId, log.createdAt);
    if (byId.get(log.enrollmentId)?.classId !== log.classId) continue;
    if (!messages.has(log.enrollmentId)) messages.set(log.enrollmentId, []);
    messages.get(log.enrollmentId).push(log);
  }

  function summary(draft: PrivateEnrolment): InvoicePlacement | undefined {
    if (!draft?.seats[0]?.enrollmentId) return;
    const learners: InvoicePlacement['learners'] = [];
    const dates: number[] = [];
    let guardian = '', programme = '';
    for (const seat of draft.seats) {
      const e = byId.get(seat.enrollmentId);
      const batch = seat.batch ?? draft.batch;
      if (!e || e.studentId !== seat.studentId || e.programId !== (seat.programId ?? draft.programId) || (e.originalBatchNumber ?? e.batchNumber) !== batch ||
          e.student.familyId !== draft.familyId || !e.student.family || e.student.family.isArchived || e.status === 'DROPPED') return;
      const primary = e.student.family.guardians;
      if (primary.length !== 1 || primary[0].id !== draft.guardianId) return;
      guardian = nameOf(primary[0]);
      const title = e.program.name + ' · ' + e.program.year;
      programme ||= title;
      const name = nameOf(e.student);
      const origin = seat.programId ? { programme: title, batch } : {};
      if (!e.class || e.status === 'WAITLIST') {
        learners.push({ name, ...origin });
        continue;
      }
      const mail = (messages.get(e.id) ?? []).filter(log => !e.placementChangedAt || log.createdAt >= e.placementChangedAt);
      // Older Enrollments placements may predate audit events. Use the first
      // assignment message, never the most recent resend or invoice lookup.
      const time = placements.get(e.id) ?? oldestNotice.get(e.id);
      dates.push(time?.getTime() ?? (seat.classId === e.classId ? Date.parse(draft.savedAt) : e.updatedAt.getTime()));
      learners.push({ name, ...origin, active: e.status === 'ASSIGNED', group: (batch !== e.batchNumber ? 'Batch ' + e.batchNumber + ' · ' : '') + e.class.name, course: e.class.course?.name, schedule: e.class.schedule, ...assignmentEmail(mail) });
    }
    const purchases = new Set(draft.seats.map(s => byId.get(s.enrollmentId).paymentRecords[0]?.admissionPayment?.purchaseId));
    return { guardian, programme, batch: draft.batch, learners,
      purchaseId: purchases.size === 1 ? [...purchases][0] : undefined,
      ...(dates.length === learners.length && { completedAt: new Date(Math.max(...dates)).toISOString() }) };
  }
  return { ...view, rows: view.rows.map(row => ({ ...row, placement: summary(row.enrolment) })) };
}
