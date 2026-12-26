import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getActiveSessionUser, type ActiveSessionUser } from '@/lib/auth';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import { rateLimit } from '@/lib/rate-limit';
import { admissionsBatchOpen } from '@/lib/program-enrollment-availability';
import { batchEnded, checkedRecipients, checkOfficer, commitGroup, expectedCourse, groupSelect, occupants,
  placementInclude, PlacementError, requirePlacement as check, type PlacementRow } from '@/lib/admissions-placement';
import { notifyAdmissionsPlacement, sendEnrollmentAssignmentNotification } from '@/lib/enrollment-notifications';
import prisma from '@/lib/prisma';

const json = (data: object, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (error: string, status = 409) => json({ error }, status);
const isAdmin = (actor: ActiveSessionUser) => ['ADMIN', 'SUPERADMIN'].includes(actor.role);
const access = async (req: NextRequest) => {
  if (!reviewEnabled()) return fail('Unavailable.', 404);
  const actor = await getActiveSessionUser(req);
  if (!actor) return fail('Sign in again.', 401);
  if (!hasPermission(actor.role, PERMISSIONS.MANAGE_ADMISSIONS) ||
      (!isAdmin(actor) && actor.role !== 'CUSTOMER_SUPPORT')) return fail('Access denied.', 403);
  return actor;
};

// Support sees a minimal work list. Directory, contact, invoice and bank details
// are excluded. A second request checks the individual family and placement.
export async function GET(req: NextRequest) {
  const actor = await access(req);
  if (actor instanceof NextResponse) return actor;
  const mode = req.nextUrl.searchParams.get('queue');
  if (mode !== 'waiting' && mode !== 'review' && mode !== 'email') return fail('Select a list.', 400);
  if (mode !== 'waiting' && !isAdmin(actor)) return fail('Admin review required.', 403);
  const offset = Number(req.nextUrl.searchParams.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return fail('Invalid page.', 400);
  // A retry clears a failure only for that address and that class assignment.
  const issues = mode === 'email' ? await prisma.$queryRaw<{id:string}[]>`
    SELECT DISTINCT latest.id FROM (
      SELECT DISTINCT ON (e.id, lower(trim(m."recipientEmail"))) e.id, m.status
      FROM "ProgramEnrollment" e JOIN "EmailLog" m ON m."enrollmentId" = e.id AND m."classId" = e."classId"
      WHERE e.status = 'ASSIGNED' AND m."eventType" = 'CLASS_ASSIGNMENT'
        AND (e."placementChangedAt" IS NULL OR m."createdAt" >= e."placementChangedAt")
      ORDER BY e.id, lower(trim(m."recipientEmail")), m."createdAt" DESC, m.id DESC
    ) latest WHERE latest.status IN ('FAILED', 'BOUNCED') ORDER BY latest.id LIMIT 26 OFFSET ${offset}` : [];
  const rows = await prisma.programEnrollment.findMany({
    where: mode === 'email' ? { id: { in: issues.map(i => i.id) } } :
      mode === 'review' ? { placementReview: { isNot: null } } :
      { status: 'WAITLIST', paymentStatus: { in: ['COMPLETED','CONFIRMED'] }, classId: null,
        student: { family: { isArchived: false } }, placementReview: null },
    orderBy: [{ enrollmentDate: 'asc' }, { id: 'asc' }], skip: mode === 'email' ? 0 : offset, take: 26,
    select: { id: true, batchNumber: true, claimedById: true, claimExpiresAt: true, status: true,
      program: { select: { name: true, year: true } },
      student: { select: { firstName: true, lastName: true, familyId: true } } },
  });
  return json({ more: rows.length > 25, rows: rows.slice(0,25).map(row => ({
    id: row.id, familyId: row.student.familyId,
    name: row.student.firstName + ' ' + (isAdmin(actor) ? row.student.lastName : row.student.lastName.slice(0,1) + '.'),
    status: row.status, program: row.program.name + ' · ' + row.program.year + ' · Batch ' + row.batchNumber,
    busy: !!row.claimedById && row.claimedById !== actor.userId && (!row.claimExpiresAt || row.claimExpiresAt > new Date()),
  })) });
}

type Tx = Prisma.TransactionClient;
type RequestData = { action: string; enrollmentId: string; familyId?: string; classId?: string; version?: string;
  targetVersion?: string; parentAgreed?: boolean; reason?: string; confirmRate?: number; recipients?: string[]; logId?: string };
const version = (row: PlacementRow) => [row.updatedAt.toISOString(), row.classId, row.placementReview?.createdAt.toISOString()].join('|');
const groupName = (g: PlacementRow['class']) => g ? { name: g.name, course: g.course.name, batch: g.batch, schedule: g.schedule } : null;

async function delivery(tx: Tx, row: PlacementRow) {
  if (!row.classId) return [];
  const logs = await tx.emailLog.findMany({ where: { enrollmentId: row.id, studentId: row.studentId,
    classId: row.classId, eventType: 'CLASS_ASSIGNMENT',
    ...(row.placementChangedAt && { createdAt: { gte: row.placementChangedAt } }) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, recipientEmail: true, status: true, payload: true } });
  const seen = new Set<string>();
  const eligible = checkedRecipients(row).map(item => item.split(' · ')[1]);
  return logs.flatMap(log => {
    const address = log.recipientEmail.trim().toLowerCase();
    if (seen.has(address)) return [];
    seen.add(address);
    const current = eligible.includes(address);
    return [{ id: log.id, address: current ? address : 'Former recipient', status: log.status,
      retry: current && log.status === 'FAILED', transfer: (log.payload as { transfer?: boolean })?.transfer === true }];
  });
}
async function inspect(tx: Tx, row: PlacementRow, admin: boolean) {
  const [courseId, groups, rate, mail] = await Promise.all([
    expectedCourse(tx, row),
    tx.class.findMany({ where: { programId: row.programId, isArchived: false }, select: { ...groupSelect, updatedAt: true },
      orderBy: [{ batch: 'asc' }, { name: 'asc' }] }),
    tx.pricingConfig.findUnique({ where: { priceType: row.priceType }, select: { amount: true, isActive: true } }),
    delivery(tx, row),
  ]);
  const requestedCourse = !row.class && courseId
    ? await tx.course.findUnique({ where: { id: courseId }, select: { name: true } }) : null;
  const review = row.placementReview;
  return { admin, name: row.student.firstName + ' ' + row.student.lastName,
    program: row.program.name + ' · ' + row.program.year, batch: row.batchNumber, version: version(row),
    requestedCourse: requestedCourse?.name, current: groupName(row.class), recipients: checkedRecipients(row), paid: row.paymentStatus !== 'PENDING', mail,
    review: review && { reason: review.reason, classId: review.requestedClassId, parentAgreed: review.parentAgreed },
    choices: groups.filter(g => g.id !== row.classId).map(g => {
      const changed = g.batch !== row.batchNumber || !!courseId && g.courseId !== courseId;
      const closed = !row.classId && !admissionsBatchOpen(row.program, g.batch);
      const seats = Math.max(0, g.capacity - occupants(g).size);
      const priceCheck = changed && (!rate?.isActive || rate.amount !== row.priceAmount || rate.amount <= 0);
      return { ...groupName(g), id: g.id, targetVersion: g.updatedAt.toISOString(), seats, changed,
        restricted: changed || closed, fee: changed && admin && !priceCheck ? rate.amount : undefined,
        block: batchEnded(row, g.batch) ? 'Batch ended' : priceCheck ? 'Separate fee review required' :
          !seats ? 'Class full' : !g.course.emailTemplate?.isActive ? 'Missing class email template' : '',
      };
    }).sort((a,b) => Number(a.restricted) - Number(b.restricted) || Number(!!a.block) - Number(!!b.block)) };
}
export type PlacementPreview = Awaited<ReturnType<typeof inspect>>;

async function run(tx: Tx, actor: ActiveSessionUser, input: RequestData) {
  const { action, enrollmentId } = input;
  const admin = isAdmin(actor);
  const row = await tx.programEnrollment.findUnique({ where: { id: enrollmentId }, include: placementInclude });
  check(row && (admin || (row.student.familyId && row.student.familyId === input.familyId && !row.student.family?.isArchived)),
    'This learner is unavailable. Reopen the family.');
  check(row.status === 'WAITLIST' || row.status === 'ASSIGNED', 'Only active enrolments can be changed.');
  checkOfficer(row, actor.userId);
  if (action === 'inspect') return { preview: await inspect(tx, row, admin) };
  check(input.version === version(row), 'The placement changed. Reopen the case before continuing.');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  check(reason.length <= 500, 'Use at most 500 characters.');
  if (action === 'retry') {
    check(row.classId && row.status === 'ASSIGNED', 'Check the current placement.');
    const item = (await delivery(tx, row)).find(log => log.id === input.logId);
    check(item?.retry, 'This address is no longer eligible for retry. Check the current delivery status.');
    // A failed log may be retried once. A later failure has its own ID.
    await tx.accessEvent.create({ data: { id: 'placement-retry-' + item.id, actorId: actor.userId, targetId: row.id,
      reason: 'Retry current failed class email', action: 'placement.retry', before: { logId: item.id }, after: { classId: row.classId } } });
    return { retry: { classId: row.classId, studentId: row.studentId, enrollmentId, recipientEmail: item.address,
      transfer: item.transfer, triggeredById: actor.userId, resendOfLogId: item.id, manualResend: true,
      expectedRecipients: checkedRecipients(row), placementChangedAt: row.placementChangedAt ?? undefined } };
  }
  if (action === 'resolve') {
    check(admin && row.placementReview && reason.length >= 3, 'Admin must record the outcome.');
    await tx.placementReview.delete({ where: { enrollmentId } });
    await tx.accessEvent.create({ data: { actorId: actor.userId, targetId: row.id, reason, action: 'placement.resolve',
      before: { requestedClassId: row.placementReview.requestedClassId }, after: { classId: row.classId } } });
    return { message: 'Review closed. The enrolment and payment are unchanged.' };
  }
  const target = input.classId ? await tx.class.findFirst({ where: { id: input.classId, programId: row.programId, isArchived: false },
    select: { ...groupSelect, updatedAt: true } }) : null;
  if (action === 'refer') {
    check(!row.placementReview && reason.length >= 3 && (!input.classId || target), 'Add a reason or refresh the existing review.');
    const requestedClassId = target?.id ?? null;
    const parentAgreed = input.parentAgreed === true;
    await tx.placementReview.create({ data: { enrollmentId, requestedClassId, reason, parentAgreed, raisedById: actor.userId } });
    if (row.claimedById) await tx.programEnrollment.update({ where: { id: row.id }, data: { claimedById: null, claimExpiresAt: null } });
    await tx.accessEvent.create({ data: { actorId: actor.userId, targetId: row.id, reason, action: 'placement.refer',
      before: { classId: row.classId }, after: { requestedClassId, parentAgreed } } });
    return { message: 'Sent to Admin review. The current seat and payment are unchanged.' };
  }
  check(action === (row.classId ? 'transfer' : 'place'), 'Reload the current class.');
  check(target && target.updatedAt.toISOString() === input.targetVersion, 'This class changed. Reopen the case and check the seats.');
  check(JSON.stringify(checkedRecipients(row)) === JSON.stringify(input.recipients), 'Contacts changed. Check the recipients again.');
  const placement = await commitGroup(tx, row, target, actor.userId, {
    admin, parentAgreed: input.parentAgreed === true, reason, confirmRate: input.confirmRate,
  });
  return { placement };
}

export async function POST(req: NextRequest) {
  const actor = await access(req);
  if (actor instanceof NextResponse) return actor;
  const origin = req.headers.get('origin');
  const local = process.env.ADMISSIONS_REVIEW === 'local' && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin || '') &&
    origin === 'http://' + req.headers.get('host');
  if ((!local && origin !== 'https://staging.9jacodekids.com') || req.headers.get('sec-fetch-site') === 'cross-site' ||
    req.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail('Invalid request.', 403);
  const limited = rateLimit(req, { keyPrefix: 'group-placement:' + actor.userId, limit: 75, windowMs: 60000 });
  if (limited) return limited;
  const input = await req.json().catch(() => null);
  if (!input || typeof input.enrollmentId !== 'string' || !input.enrollmentId ||
    (input.classId != null && typeof input.classId !== 'string') ||
    !['inspect', 'place', 'transfer', 'retry', 'refer', 'resolve'].includes(input.action)) return fail('Select an enrolment.', 400);
  if (input.action === 'resolve' && !isAdmin(actor)) return fail('Admin approval required.', 403);
  try {
    const result = await prisma.$transaction(tx => run(tx, actor, input), { isolationLevel: 'Serializable' });
    if (result.placement) {
      const mail = await notifyAdmissionsPlacement(result.placement);
      return json({ message: (result.placement.transfer ? 'Transfer saved. ' : 'Learner placed. ') + mail });
    }
    if (result.retry) {
      const { studentId, classId, ...options } = result.retry;
      const sent = await sendEnrollmentAssignmentNotification(studentId, classId, options).catch(() => null);
      return json({ message: sent?.success ? 'Class email resent to the selected address.' : 'Check delivery status before sending again.' });
    }
    return json(result);
  } catch (err) {
    if (err instanceof PlacementError) return fail(err.message);
    if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2034','P2002','P2025'].includes(err.code))
      return fail('Another officer updated this case. Reopen it to see the latest status.');
    return fail('Could not complete the action. Refresh and check the current placement.', 500);
  }
}
