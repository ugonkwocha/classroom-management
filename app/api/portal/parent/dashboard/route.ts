import { NextRequest, NextResponse } from 'next/server';
import { getActiveSessionUser } from '@/lib/auth';
import { AccessDeniedError } from '@/lib/access-control';
import { getParentDashboard } from '@/lib/parent-dashboard';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import prisma from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const user = await getActiveSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (user.role !== 'PARENT') return NextResponse.json({ error: 'Switch workspaces first.' }, { status: 403 });

    const dashboard = await getParentDashboard(user.userId);
    const registrations = [];
    if (reviewEnabled()) {
      const guardians = await prisma.parentGuardian.findMany({
        where: { userId: user.userId, isPrimary: true, isActive: true, needsReview: false,
          family: { isArchived: false } }, select: { id: true, email: true, familyId: true },
      });
      if (guardians.length) {
        const rows = await prisma.admissionRegistration.findMany({
          where: { revokedAt: null, archivedAt: null, isExample: false, OR: guardians.map(g => ({
            guardianId: g.id, familyId: g.familyId, email: g.email?.trim().toLowerCase() || '',
          })) },
          orderBy: { createdAt: 'desc' },
          select: { id: true, createdAt: true, familyId: true, learners: { select: { studentId: true } } },
        });
        for (const row of rows) {
          const family = dashboard.families.find(f => f.id === row.familyId);
          if (family && row.learners.every(l => !l.studentId || family.children.some(c => c.id === l.studentId))) {
            registrations.push({ id: row.id, createdAt: row.createdAt, family: family.displayName, count: row.learners.length });
          }
        }
      }
    }
    return NextResponse.json({ ...dashboard, registrations }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Parent dashboard error:', error);
    return NextResponse.json({ error: 'Unable to load parent dashboard' }, { status: 500 });
  }
}
