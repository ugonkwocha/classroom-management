import { NextResponse } from 'next/server';
import { getActiveSessionUser } from '@/lib/auth';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { currentGroupWhere, activeBatch, participantLink } from '@/lib/group-supervision';
import prisma from '@/lib/prisma';

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const schedule = { select: { batchNumber: true, startDate: true, endDate: true } } as const;

export async function GET(request: Request) {
  const user = await getActiveSessionUser(request);
  if (!user) return fail('Sign in again.', 401);
  if (!hasPermission(user.role, PERMISSIONS.OBSERVE_GROUPS)) return fail('Forbidden', 403);
  const review = hasPermission(user.role, PERMISSIONS.REVIEW_OBSERVATIONS);
  const now = new Date();
  const [groups, reports] = await Promise.all([
    prisma.class.findMany({
      where: currentGroupWhere(now), orderBy: { name: 'asc' },
      select: {
        id: true, batch: true, name: true, schedule: true, slot: true, meetLink: true,
        teacher: { select: { firstName: true, lastName: true } },
        program: { select: { name: true, batchSchedules: schedule } },
        enrollments: { where: { status: 'ASSIGNED' }, select: {
          student: { select: { id: true, firstName: true, lastName: true } },
        } },
        sessions: { where: { heldAt: { lte: now } }, orderBy: { heldAt: 'desc' }, take: 1,
          select: { status: true, heldAt: true, attendance: { select: { studentId: true, status: true } } } },
      },
    }),
    prisma.groupObservation.findMany({
      where: review ? {} : { reporterId: user.userId },
      orderBy: [{ reviewedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
      select: { id: true, classId: true, note: true, createdAt: true, resolution: true, reviewedAt: true },
    }),
  ]);
  const classes = groups.filter(g => activeBatch(g.batch, g.program.batchSchedules, now)).map(g => {
    const last = g.sessions[0];
    const attendance = new Map(last?.attendance.map(a => [a.studentId, a.status]));
    return {
      id: g.id, name: g.name, schedule: g.schedule, slot: g.slot, program: g.program.name,
      tutor: g.teacher ? g.teacher.firstName + ' ' + g.teacher.lastName : null,
      link: participantLink(g.meetLink), last: last ? { status: last.status, heldAt: last.heldAt } : null,
      roster: g.enrollments.map(({ student }) => ({
        name: student.firstName + ' ' + student.lastName, attendance: attendance.get(student.id) || null,
      })),
    };
  });
  const names = await prisma.class.findMany({ where: { id: { in: reports.map(r => r.classId) } }, select: { id: true, name: true } });
  const byId = new Map(names.map(c => [c.id, c.name]));
  return NextResponse.json({ classes, review, reports: reports.map(({ classId, ...r }) =>
    ({ ...r, group: byId.get(classId) || 'Former class' })) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const user = await getActiveSessionUser(request);
  if (!user) return fail('Sign in again.', 401);
  if (!hasPermission(user.role, PERMISSIONS.OBSERVE_GROUPS)) return fail('Forbidden', 403);
  const body = await request.json().catch(() => null);
  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  if (!note || note.length > 1000) return fail('Enter a brief observation or outcome.');
  if (body.reportId !== undefined) {
    if (!hasPermission(user.role, PERMISSIONS.REVIEW_OBSERVATIONS)) return fail('Admin review required.', 403);
    if (typeof body.reportId !== 'string') return fail('Choose a report.');
    const result = await prisma.groupObservation.updateMany({
      where: { id: body.reportId, reviewedAt: null },
      data: { reviewedAt: new Date(), reviewedBy: user.userId, resolution: note },
    });
    if (!result.count) return fail('Report unavailable or already reviewed.', 409);
  } else {
    if (typeof body.classId !== 'string') return fail('Choose a class.');
    const now = new Date();
    const group = await prisma.class.findFirst({ where: { ...currentGroupWhere(now), id: body.classId },
      select: { batch: true, program: { select: { batchSchedules: schedule } } } });
    if (!group || !activeBatch(group.batch, group.program.batchSchedules, now)) return fail('Class unavailable.', 404);
    await prisma.groupObservation.create({ data: { reporterId: user.userId, classId: body.classId, note } });
  }
  return NextResponse.json({ ok: true });
}
