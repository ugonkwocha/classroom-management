import type { Prisma, ProgramEnrollment } from '@prisma/client';
import { MISSING_PREPARATION_TEMPLATE_ERROR } from './course-email-template-requirements';
import { admissionsBatchOpen } from './program-enrollment-availability';
import { assignmentAddresses, assignmentRecipients } from './enrollment-notifications';

export class PlacementError extends Error {}
export function requirePlacement(ok: unknown, message: string): asserts ok {
  if (!ok) throw new PlacementError(message);
}

export function checkOfficer(row: ProgramEnrollment, actorId: string) {
  if (row.claimedById && row.claimedById !== actorId && (!row.claimExpiresAt || row.claimExpiresAt > new Date())) {
    throw new PlacementError('Another officer has this case.');
  }
}

type Tx = Prisma.TransactionClient;
export const groupSelect = {
  id: true, programId: true, name: true, batch: true, courseId: true, schedule: true, isArchived: true,
  course: { select: { name: true, emailTemplate: { select: { isActive: true } } } },
  students: true, capacity: true, enrollments: { where: { status: 'ASSIGNED' }, select: { studentId: true } },
} satisfies Prisma.ClassSelect;
type Group = Prisma.ClassGetPayload<{select: typeof groupSelect}>;

// A legacy roster and assigned enrolments can describe the same seat.
export function occupants(group: Pick<Group, 'students' | 'enrollments'>) {
  return new Set([...group.students, ...group.enrollments.map(e => e.studentId)]);
}
export const placementInclude = {
  program: { include: { batchSchedules: true } }, placementReview: true,
  class: { select: { id: true, name: true, courseId: true, batch: true, schedule: true, course: { select: { name: true } } } },
  student: { select: {
    firstName: true, lastName: true, email: true, parentEmail: true, familyId: true,
    family: { select: { isArchived: true, guardians: { where: { isActive: true }, select: {
      firstName: true, lastName: true, email: true, isPrimary: true, needsReview: true, isActive: true,
    } } } },
  } },
} satisfies Prisma.ProgramEnrollmentInclude;
export type PlacementRow = Prisma.ProgramEnrollmentGetPayload<{include: typeof placementInclude}>;

export function checkedRecipients(row: PlacementRow) {
  const family = row.student.family;
  const primary = family?.guardians.filter(g => g.isPrimary) || [];
  if (family && (family.isArchived || primary.length !== 1 || primary[0].needsReview)) return [];
  const recipients = assignmentAddresses(assignmentRecipients(row.student));
  return recipients.some(r => r.startsWith('Guardian · ')) ? recipients : [];
}

export function batchEnded(row: PlacementRow, batch: number) {
  const end = row.program.batchSchedules.find(s => s.batchNumber === batch)?.endDate;
  return !!end && end.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10);
}

export async function expectedCourse(tx: Tx, row: PlacementRow) {
  if (row.class) return row.class.courseId;
  if (row.requestedCourseId) return row.requestedCourseId;
  const imported = await tx.confirmedRegistrationImportChild.findFirst({
    where: { enrollmentId: row.id, studentId: row.studentId, courseId: { not: null } },
    select: { courseId: true }, orderBy: { createdAt: 'desc' },
  });
  return imported?.courseId;
}

type Approval = { reason: string; parentAgreed: boolean; admin: boolean; confirmRate?: number };

// Shared by the register, the family desk and invoice placement. Run only
// inside a serializable transaction. A transfer never edits a financial record.
export async function checkDestination(tx: Tx, row: PlacementRow, target: Group, actorId: string, approval?: Approval) {
  const moving = row.status === 'ASSIGNED' && !!row.class;
  checkOfficer(row, actorId);
  requirePlacement(moving || (row.status === 'WAITLIST' && !row.classId), 'Choose an active enrolment.');
  requirePlacement(row.paymentStatus !== 'PENDING', 'Confirm the payment before placement.');
  requirePlacement(!row.placementReview || approval?.admin, 'This case is with Admin for review.');
  requirePlacement(!target.isArchived && target.programId === row.programId && target.id !== row.classId &&
    target.batch >= 1 && target.batch <= row.program.batches, 'Choose another active class in this programme.');
  requirePlacement(!batchEnded(row, target.batch), 'This batch has ended. Choose an active batch.');
  const requested = await expectedCourse(tx, row);
  const changed = target.batch !== row.batchNumber || !!requested && requested !== target.courseId;
  const closed = !moving && !admissionsBatchOpen(row.program, target.batch);
  if (changed || closed) requirePlacement(approval?.admin, 'Admin approval is required for a different course, batch or closed intake.');
  if (moving || changed || closed || row.placementReview) {
    requirePlacement(approval && approval.reason.trim().length >= 3, 'Enter a reason for this decision.');
    if (moving || changed) requirePlacement(approval.parentAgreed, 'Confirm the parent agreed to this change.');
  }
  if (changed) {
    const rate = await tx.pricingConfig.findUnique({ where: { priceType: row.priceType } });
    requirePlacement(rate?.isActive && rate.amount > 0 && rate.amount === row.priceAmount && approval?.confirmRate === rate.amount,
      'The fee could not be matched. Refer this payment for separate review.');
  }
  const members = occupants(target);
  const duplicate = await tx.programEnrollment.findFirst({ where: { id: { not: row.id }, studentId: row.studentId,
    programId: row.programId, batchNumber: target.batch, status: { in: target.batch === row.batchNumber ? ['ASSIGNED'] : ['WAITLIST','ASSIGNED'] } } });
  requirePlacement(!duplicate && !members.has(row.studentId) && members.size < target.capacity, 'Group full or learner already assigned.');
  requirePlacement(target.course.emailTemplate?.isActive, MISSING_PREPARATION_TEMPLATE_ERROR);
  const recipients = checkedRecipients(row);
  requirePlacement(recipients.length, 'Check the primary guardian and email address before placement.');
  return recipients;
}

export async function commitGroup(tx: Tx, row: PlacementRow, target: Group, actorId: string, approval?: Approval) {
  const recipients = await checkDestination(tx, row, target, actorId, approval);
  const now = new Date();
  if (row.classId) {
    const prior = await tx.class.findUniqueOrThrow({ where: { id: row.classId }, select: { students: true } });
    await tx.class.update({ where: { id: row.classId }, data: { students: prior.students.filter(id => id !== row.studentId) } });
  }
  await tx.class.update({ where: { id: target.id }, data: { students: [...target.students, row.studentId] } });
  await tx.programEnrollment.update({ where: { id: row.id }, data: {
    status: 'ASSIGNED', classId: target.id, claimedById: null, claimExpiresAt: null, placementChangedAt: now,
    requestedCourseId: target.courseId, batchNumber: target.batch,
    ...(row.batchNumber !== target.batch && { originalBatchNumber: row.originalBatchNumber ?? row.batchNumber }),
  } });
  if (row.placementReview) await tx.placementReview.delete({ where: { enrollmentId: row.id } });
  await tx.accessEvent.create({ data: { actorId, targetId: row.id, action: 'place', createdAt: now,
    reason: approval?.reason.trim() || 'Admissions case',
    before: { status: row.status, classId: row.classId, courseId: row.class?.courseId ?? row.requestedCourseId, batch: row.batchNumber },
    after: { action: row.classId ? 'transfer' : 'place', classId: target.id, courseId: target.courseId, batch: target.batch,
      parentAgreed: !!approval?.parentAgreed, reviewed: !!row.placementReview, confirmedFee: approval?.confirmRate ?? null } } });
  return { studentId: row.studentId, classId: target.id, enrollmentId: row.id, triggeredById: actorId,
    expectedRecipients: recipients, transfer: !!row.classId, placementChangedAt: now };
}

export async function placeWaitlisted(tx: Tx, row: ProgramEnrollment, classId: string, actorId: string) {
  const active = await tx.programEnrollment.findUnique({ where: { id: row.id }, include: placementInclude });
  requirePlacement(active?.status === 'WAITLIST' && !active.classId && active.paymentStatus !== 'PENDING', 'Select a paid, waitlisted learner.');
  const group = await tx.class.findUnique({ where: { id: classId }, select: groupSelect });
  requirePlacement(group, 'Choose an available group.');
  return commitGroup(tx, active, group, actorId);
}
