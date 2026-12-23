import prisma from '@/lib/prisma';
import { mfaDeadline } from './mfa-crypto';

export const managedRoles = ['superadmin', 'admin', 'staff', 'customer_support', 'supervisor', 'tutor'];

export function environmentDeadline(roles: string[]) {
  return roles.some(role => role === 'admin' || role === 'superadmin') ? mfaDeadline() : null;
}

// A secondary role can add a requirement, never postpone another role's deadline.
export async function enrollmentDeadline(roles: string[], db = prisma.role) {
  const slugs = managedRoles.filter(role => roles.includes(role));
  if (!slugs.length) return null;
  const row = await db.findFirst({
    where: { slug: { in: slugs }, mfaRequiredAt: { not: null } },
    orderBy: { mfaRequiredAt: 'asc' }, select: { mfaRequiredAt: true },
  });
  const configured = row?.mfaRequiredAt?.toISOString();
  const baseline = environmentDeadline(slugs);
  return configured && (!baseline || configured < baseline) ? configured : baseline;
}

export function due(deadline: string | null) {
  return !!deadline && Date.parse(deadline) <= Date.now();
}
