import type { Prisma } from '@prisma/client';

// Batch dates are stored as calendar dates. Never infer a current term from a stale class list.
export function currentGroupWhere(now = new Date()): Prisma.ClassWhereInput {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  return {
    isArchived: false,
    program: {
      type: { in: ['WEEKEND_CLUB', 'HOLIDAY_CAMP'] },
      batchSchedules: { some: { startDate: { lte: day }, endDate: { gte: day } } },
    },
  };
}

export function activeBatch(batch: number, schedules: { batchNumber: number; startDate: Date; endDate: Date | null }[], now: Date) {
  const today = now.toISOString().slice(0, 10);
  return schedules.some(s => s.batchNumber === batch && s.endDate &&
    s.startDate.toISOString().slice(0, 10) <= today && s.endDate.toISOString().slice(0, 10) >= today);
}

export function participantLink(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(url.pathname)
      ? url.origin + url.pathname : null;
  } catch { return null; }
}
