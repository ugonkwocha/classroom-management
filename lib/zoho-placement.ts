import type { EmailLogStatus } from '@prisma/client';
import prisma from './prisma';
import type { InvoicePlacement, PrivateEnrolment } from './zoho-admissions';
import type { TrialView, ConfirmationView } from './zoho-invoice-trial';
import { nameOf } from './zoho-matching';

// Newest first. A successful resend resolves only that recipient's warning.
export function assignmentEmail(entries: { recipientEmail: string; status: EmailLogStatus }[]) {
  const recipients = new Map<string, EmailLogStatus>();
  for (const entry of entries) {
    if (!recipients.has(entry.recipientEmail)) recipients.set(entry.recipientEmail, entry.status);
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
      id: true, studentId: true, programId: true, batchNumber: true, status: true, updatedAt: true, classId: true,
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
      select: { targetId: true, createdAt: true, after: true }, orderBy: { createdAt: 'desc' } }),
    prisma.emailLog.findMany({ where: { eventType: 'CLASS_ASSIGNMENT', enrollmentId: { in: ids } },
      select: { enrollmentId: true, classId: true, recipientEmail: true, status: true, createdAt: true },
      orderBy: { createdAt: 'desc' } }),
  ], { isolationLevel: 'RepeatableRead' });
  const byId = new Map(enrolments.map(e => [e.id, e]));
  const placements = new Map<string, Date>();
  for (const event of events) {
    const id = event.targetId;
    if (!placements.has(id) && (event.after as { classId?: string })?.classId === byId.get(id)?.classId) {
      placements.set(id, event.createdAt);
    }
  }
  const messages = new Map<string, typeof logs>();
  for (const log of logs) {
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
      if (!e || e.studentId !== seat.studentId || e.programId !== draft.programId || e.batchNumber !== draft.batch ||
          e.student.familyId !== draft.familyId || !e.student.family || e.student.family.isArchived || e.status === 'DROPPED') return;
      const primary = e.student.family.guardians;
      if (primary.length !== 1 || primary[0].id !== draft.guardianId) return;
      guardian = nameOf(primary[0]);
      programme = e.program.name + ' · ' + e.program.year;
      const name = nameOf(e.student);
      if (!e.class || e.status === 'WAITLIST') {
        learners.push({ name });
        continue;
      }
      const mail = messages.get(e.id) ?? [];
      // Older Enrollments placements may predate audit events. Use the first
      // assignment message, never the most recent resend or invoice lookup.
      const time = placements.get(e.id) ?? mail[mail.length - 1]?.createdAt;
      dates.push(time?.getTime() ?? (seat.classId === e.classId ? Date.parse(draft.savedAt) : e.updatedAt.getTime()));
      learners.push({ name, group: e.class.name, course: e.class.course?.name, schedule: e.class.schedule, ...assignmentEmail(mail) });
    }
    const purchases = new Set(draft.seats.map(s => byId.get(s.enrollmentId).paymentRecords[0]?.admissionPayment?.purchaseId));
    return { guardian, programme, batch: draft.batch, learners,
      purchaseId: purchases.size === 1 ? [...purchases][0] : undefined,
      ...(dates.length === learners.length && { completedAt: new Date(Math.max(...dates)).toISOString() }) };
  }
  return { ...view, rows: view.rows.map(row => ({ ...row, placement: summary(row.enrolment) })) };
}
