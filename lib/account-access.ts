import type { Prisma, UserRole } from '@prisma/client';
import { availableWorkspaces, operationalRoles } from './workspaces';
import { mergeRoleSlugs } from './access-control';

export const operationalAccounts: UserRole[] = ['STAFF', ...operationalRoles];
export const publicAccountFields = {
  id: true, email: true, firstName: true, lastName: true, role: true,
  isActive: true, createdAt: true, updatedAt: true,
  assignedRoles: { select: { roleSlug: true } },
  paymentDuty: { select: { grantedAt: true } },
} as const;
type Account = Prisma.UserGetPayload<{ select: typeof publicAccountFields }>;

export function accountView({ assignedRoles, paymentDuty, ...account }: Account) {
  const roleSlugs = availableWorkspaces(account.role, mergeRoleSlugs(assignedRoles.map(r => r.roleSlug), account.role));
  return { ...account, roleSlugs, paymentMatching: !!paymentDuty && account.isActive && roleSlugs.includes('customer_support') };
}

export function accessSnapshot(account: Account) {
  const { role, isActive, roleSlugs, paymentMatching } = accountView(account);
  return { role, isActive, roleSlugs, paymentMatching };
}

export async function invalidateAccess(tx: Prisma.TransactionClient, userId: string) {
  await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
  await tx.mfaChallenge.deleteMany({ where: { userId } });
}
