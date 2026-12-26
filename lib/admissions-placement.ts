import type { Prisma, ProgramEnrollment } from '@prisma/client';
import { ensureClassHasActivePreparationTemplate } from './course-email-template-requirements';

export class PlacementError extends Error {}

export function checkOfficer(row: ProgramEnrollment, actorId: string) {
  if (row.claimedById && row.claimedById !== actorId && (!row.claimExpiresAt || row.claimExpiresAt > new Date())) {
    throw new PlacementError('Another officer has this case.');
  }
}

// Call inside a serializable transaction after checking the family and batch.
// Both roster representations can contain the same learner.
export async function placeWaitlisted(tx: Prisma.TransactionClient, row: ProgramEnrollment, classId: string, actorId: string) {
  checkOfficer(row, actorId);
  if (row.status !== 'WAITLIST' || row.classId || row.paymentStatus === 'PENDING') {
    throw new PlacementError('Select a paid, waitlisted learner.');
  }
  const target = await tx.class.findFirst({
    where: { id: classId, programId: row.programId, batch: row.batchNumber, isArchived: false },
    select: { students: true, capacity: true, enrollments: { where: { status: 'ASSIGNED' }, select: { studentId: true } } },
  });
  if (!target) throw new PlacementError('Choose an available group.');
  const members = new Set([...target.students, ...target.enrollments.map(e => e.studentId)]);
  const duplicate = await tx.programEnrollment.findFirst({ where: { studentId: row.studentId,
    programId: row.programId, batchNumber: row.batchNumber, status: 'ASSIGNED' } });
  if (duplicate || members.has(row.studentId) || members.size >= target.capacity) {
    throw new PlacementError('Group full or learner already assigned.');
  }
  await ensureClassHasActivePreparationTemplate(tx, classId);
  await tx.class.update({ where: { id: classId }, data: { students: [...target.students, row.studentId] } });
  await tx.programEnrollment.update({ where: { id: row.id }, data: {
    status: 'ASSIGNED', classId, claimedById: null, claimExpiresAt: null,
  } });
  await tx.accessEvent.create({ data: { actorId, targetId: row.id, action: 'place',
    reason: 'Admissions case', before: { status: row.status }, after: { action: 'place', classId } } });
  return { studentId: row.studentId, classId, enrollmentId: row.id, triggeredById: actorId };
}
