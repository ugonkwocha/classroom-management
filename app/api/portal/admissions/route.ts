import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/rate-limit';
import { sendStoredCertificate } from '@/lib/certificate-service';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { admissionsBatchOpen as available } from '@/lib/program-enrollment-availability';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import { notifyAdmissionsPlacement } from '@/lib/enrollment-notifications';
import { PlacementError, placeWaitlisted } from '@/lib/admissions-placement';
import { MISSING_PREPARATION_TEMPLATE_ERROR } from '@/lib/course-email-template-requirements';
import { primaryGuardianLegacyData } from '@/lib/family-server';
import { validBirthday } from '@/lib/learner-birthday';

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const reply = (data: unknown) => NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
const names = { firstName: true, lastName: true } as const;

export async function GET(request: Request) {
  const actor = await getActiveSessionUser(request);
  if (!actor) return fail('Sign in again.', 401);
  if (!hasPermission(actor.role, PERMISSIONS.MANAGE_ADMISSIONS)) return fail('Forbidden', 403);
  const params = new URL(request.url).searchParams;
  const id = params.get('family');
  if (!id) {
    const q = params.get('q')?.trim() || '';
    if (q.length < 3 || q.length > 80 || /[%_\\]/.test(q)) return fail('Enter at least three letters of a name or a guardian email.');
    const contains = { contains: q, mode: 'insensitive' as const };
    const matches = await prisma.family.findMany({
      where: { isArchived: false, OR: [
        { displayName: contains },
        { guardians: { some: { isActive: true, emailNormalized: q.toLowerCase() } } },
        { students: { some: { OR: [{ firstName: contains }, { lastName: contains }] } } },
      ] },
      orderBy: { displayName: 'asc' }, take: 10,
      select: { id: true, displayName: true, guardians: { where: { isPrimary: true, isActive: true }, select: names, take: 1 } },
    });
    return reply({ matches });
  }
  const family = await prisma.family.findFirst({
    where: { id, isArchived: false }, select: { id: true, displayName: true,
      guardians: { where: { isActive: true, isPrimary: true }, select: { ...names, needsReview: true }, take: 1 },
      students: { select: { id: true, ...names,
        certificates: { where: { status: 'ISSUED' }, select: { id: true, courseTitleSnapshot: true } },
        enrollments: { where: { status: { in: ['WAITLIST', 'ASSIGNED'] } },
          select: { id: true, programId: true, status: true, batchNumber: true, paymentStatus: true,
            program: { select: { name: true } }, class: { select: { name: true } },
            claimedById: true, claimExpiresAt: true } },
      } },
    },
  });
  if (!family) return fail('Family unavailable.', 404);
  const programs = await prisma.program.findMany({
    select: { id: true, name: true, type: true, batches: true, startDate: true,
      batchSchedules: { select: { batchNumber: true, startDate: true, endDate: true } },
      classes: { where: { isArchived: false }, select: { id: true, name: true, batch: true, schedule: true } } },
  });
  const options = programs.flatMap(p => Array.from({ length: p.batches }, (_, i) => i + 1)
    .filter(batch => available(p, batch)).map(batch => ({
      id: p.id, name: p.name, batch, groups: p.classes.filter(c => c.batch === batch),
    })));
  const students = family.students.map(s => ({ ...s, enrollments: s.enrollments.map(({ claimedById, claimExpiresAt, ...e }) =>
    ({ ...e, claim: !claimedById || (claimExpiresAt && claimExpiresAt <= new Date()) ? 'open' :
      claimedById === actor.userId ? 'mine' : 'busy' })) }));
  return reply({ family: { ...family, students }, options, placementEmail: reviewEnabled() });
}

const fields: Record<string, string[]> = {
  resend: ['certificateId'],
  learner: ['firstName', 'lastName'], waitlist: ['studentId', 'programId', 'batch'],
  claim: ['enrollmentId'], release: ['enrollmentId'], place: ['enrollmentId', 'classId'],
  draft: ['enrollmentId', 'suggestion', 'note'],
};

export async function POST(request: NextRequest) {
  const actor = await getActiveSessionUser(request);
  if (!actor) return fail('Sign in again.', 401);
  if (!hasPermission(actor.role, PERMISSIONS.MANAGE_ADMISSIONS)) return fail('Forbidden', 403);
  const data = await request.json().catch(() => null);
  const action = data?.action;
  if (typeof action !== 'string' || !Object.hasOwn(fields, action)) return fail('Invalid admissions task.');
  const required = ['action', 'familyId', ...fields[action]];
  const allowed = action === 'learner' ? [...required, 'dateOfBirth'] : required;
  if (Object.keys(data).some(key => !allowed.includes(key)) ||
    required.some(key => key === 'batch' ? !Number.isInteger(data.batch) :
      typeof data[key] !== 'string' || !data[key].trim() || data[key].length > (key === 'note' ? 500 : 100))) {
    return fail('Check the fields for this task.');
  }
  const { familyId, enrollmentId, classId, studentId, programId, batch } = data;
  if (action === 'learner' && data.dateOfBirth != null && data.dateOfBirth !== '' && !validBirthday(data.dateOfBirth)) {
    return fail('Enter a valid date of birth that is not in the future.');
  }
  if (action === 'resend') {
    const limited = rateLimit(request, { keyPrefix: 'admissions:certificate:' + actor.userId, limit: 5, windowMs: 60000 });
    if (limited) return limited;
    try {
      const result = await sendStoredCertificate(data.certificateId, actor.userId, null, familyId);
      if (result.success && result.sent === 1) return reply({ ok: true });
    } catch {
      // Never surface internal file locations, recipient addresses or provider errors to Support.
    }
    return fail('Unable to resend. Ask Admin to check the issued certificate and verified guardian.', 409);
  }
  try {
    const result = await prisma.$transaction(async tx => {
      const family = await tx.family.findFirst({ where: { id: familyId, isArchived: false },
        select: { guardians: { where: { isPrimary: true, isActive: true }, take: 2 } } });
      if (!family || family.guardians.length !== 1) return fail('Ask Admin to review the family link.', 409);
      const guardian = family.guardians[0];
      if (action === 'learner') {
        const firstName = data.firstName.trim(), lastName = data.lastName.trim();
        const duplicate = await tx.student.findFirst({ where: { familyId,
          firstName: { equals: firstName, mode: 'insensitive' }, lastName: { equals: lastName, mode: 'insensitive' } } });
        if (duplicate) return fail('Learner already exists. Ask Admin to review duplicates.', 409);
        const student = await tx.student.create({ data: { familyId, firstName, lastName,
          dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null, ...primaryGuardianLegacyData(guardian) } });
        await tx.accessEvent.create({ data: { actorId: actor.userId, targetId: student.id, action, reason: 'New learner', before: {}, after: { familyId } } });
        return reply({ ok: true });
      }
      if (action === 'waitlist') {
        const student = await tx.student.findFirst({ where: { id: studentId, familyId } });
        const program = await tx.program.findUnique({ where: { id: programId }, include: { batchSchedules: true } });
        if (!student || !program || !available(program, batch)) return fail('Learner or batch unavailable.', 409);
        const existing = await tx.programEnrollment.findFirst({ where: { studentId, programId, batchNumber: batch,
          status: { in: ['ASSIGNED', 'WAITLIST'] } } });
        if (existing) return fail('Already enrolled in this batch.', 409);
        const price = await tx.pricingConfig.findFirst({ where: { isActive: true, priceType: 'FULL_PRICE' } });
        if (!price) return fail('Ask Admin to check the standard price.', 409);
        const row = await tx.programEnrollment.create({ data: { studentId, programId, batchNumber: batch,
          status: 'WAITLIST', paymentStatus: 'PENDING', priceType: price.priceType, priceAmount: price.amount } });
        await tx.accessEvent.create({ data: { actorId: actor.userId, targetId: row.id, action,
          reason: 'Pending enrolment', before: {}, after: { studentId, programId, batch } } });
        return reply({ ok: true });
      }

      const row = await tx.programEnrollment.findFirst({
        where: { id: enrollmentId, student: { familyId } },
        include: { program: { include: { batchSchedules: true } }, class: true },
      });
      if (!row) return fail('Enrolment unavailable.', 404);
      if (action === 'claim' && reviewEnabled() && await tx.placementReview.findUnique({ where: { enrollmentId } })) {
        return fail('This case is with Admin for review.', 409);
      }
      if (action === 'draft') {
        if (!hasPermission(actor.role, PERMISSIONS.PREPARE_COMPLETION) || !row.class || row.class.isArchived ||
          row.status !== 'ASSIGNED' || !['COMPLETED', 'NOT_COMPLETED'].includes(data.suggestion)) return fail('Active group required.', 409);
        const draft = { studentId: row.studentId, classId: row.class.id, preparedBy: actor.userId,
          suggestion: data.suggestion, note: data.note.trim(), submittedAt: new Date() };
        await tx.completionDraft.upsert({ where: { enrollmentId }, create: { ...draft, enrollmentId }, update: draft });
      } else {
        if (row.status !== 'WAITLIST' || row.classId) return fail('Choose a waitlisted learner.', 409);
        const taken = row.claimedById && (!row.claimExpiresAt || row.claimExpiresAt > new Date());
        if (taken && row.claimedById !== actor.userId) return fail('Another officer has this case.', 409);
        if (action !== 'claim' && (!taken || row.claimedById !== actor.userId)) return fail('Claim this case first.', 409);
        if (action === 'place') {
          if (guardian.needsReview || row.paymentStatus === 'PENDING' || !available(row.program, row.batchNumber)) {
            return fail('Admin must review the guardian, payment or batch.', 409);
          }
          return placeWaitlisted(tx, row, classId, actor.userId);
        }
        await tx.programEnrollment.update({ where: { id: enrollmentId }, data: {
          claimedById: action === 'claim' ? actor.userId : null,
          claimExpiresAt: action === 'claim' ? new Date(Date.now() + 20 * 60000) : null,
        } });
      }
      await tx.accessEvent.create({ data: { actorId: actor.userId, targetId: enrollmentId, action,
        reason: 'Admissions case', before: { status: row.status }, after: { action, ...(classId && { classId }) } } });
      return reply({ ok: true });
    }, { isolationLevel: 'Serializable' });
    if (result instanceof NextResponse) return result;
    const emailStatus = reviewEnabled() ? await notifyAdmissionsPlacement(result) : undefined;
    return reply({ ok: true, emailStatus });
  } catch (err: any) {
    if (err instanceof PlacementError || err.message === MISSING_PREPARATION_TEMPLATE_ERROR) return fail(err.message, 409);
    if (err.code === 'P2034') return fail('Case changed. Reload and retry.', 409);
    return fail('Could not save the admissions task.', 500);
  }
}
