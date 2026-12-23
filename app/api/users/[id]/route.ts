import { NextResponse } from 'next/server';
import type { UserRole } from '@prisma/client';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { publicAccountFields, accountView, accessSnapshot, invalidateAccess, operationalAccounts } from '@/lib/account-access';

type Context = { params: Promise<{ id: string }> };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const staffRoles: UserRole[] = ['CUSTOMER_SUPPORT', 'SUPERVISOR'];
const internal: UserRole[] = ['ADMIN', 'SUPERADMIN', 'STAFF', ...staffRoles];

export async function GET(request: Request, { params }: Context) {
  const actor = await getActiveSessionUser(request);
  if (!actor) return fail('Sign in again.', 401);
  if (!hasPermission(actor.role, PERMISSIONS.READ_USERS)) return fail('Forbidden', 403);
  const user = await prisma.user.findUnique({ where: { id: (await params).id }, select: publicAccountFields });
  if (!user || (actor.role !== 'SUPERADMIN' && !operationalAccounts.includes(user.role))) return fail('Account unavailable.', 404);
  return NextResponse.json(accountView(user));
}

// PUT edits an internal account. PATCH is deliberately limited to a single named duty or suspension.
async function change(request: Request, { params }: Context, edit: boolean) {
  const actor = await getActiveSessionUser(request);
  if (!actor) return fail('Sign in again.', 401);
  const { id } = await params;
  if (!hasPermission(actor.role, edit ? PERMISSIONS.UPDATE_USER : PERMISSIONS.DESIGNATE_PAYMENT_MATCHING)) {
    return fail('Forbidden', 403);
  }
  const body = await request.json().catch(() => null);
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 500 || typeof body.updatedAt !== 'string') return fail('Provide a reason and reload the account.');
  if (!edit && (!['suspend', 'restore', 'grantMatching', 'revokeMatching'].includes(body.action) ||
    Object.keys(body).some(key => !['action', 'reason', 'updatedAt'].includes(key)))) return fail('Invalid action.');
  if (edit && (typeof body.isActive !== 'boolean' || typeof body.dual !== 'boolean' ||
    ![body.firstName, body.lastName, body.email].every(v => typeof v === 'string' && v.trim()))) return fail('Check account details.');

  try {
    return await prisma.$transaction(async tx => {
      const current = await tx.user.findUnique({ where: { id }, select: publicAccountFields });
      if (!current) return fail('Account unavailable.', 404);
      if (current.updatedAt.toISOString() !== body.updatedAt) return fail('Account changed. Reload before editing.', 409);
      const before = accessSnapshot(current);
      const role: UserRole = edit ? body.role : current.role;
      const active = edit ? body.isActive : body.action === 'restore' ? true : body.action === 'suspend' ? false : current.isActive;
      const replaceRoles = edit && (role !== current.role || body.dual !==
        (before.roleSlugs.includes('customer_support') && before.roleSlugs.includes('supervisor')));
      if (actor.userId === id && (!edit || replaceRoles || !active)) return fail('You cannot change your own access.', 403);
      if (edit && (!internal.includes(current.role) || !internal.includes(role) ||
        (role === 'STAFF' && current.role !== 'STAFF') || (body.dual && !staffRoles.includes(role)))) {
        return fail('Portal accounts require separate onboarding. Choose a valid operational role.');
      }
      if (!edit && !operationalAccounts.includes(current.role)) return fail('Operational accounts only.', 403);
      if (!edit && body.action === 'restore' && actor.role !== 'SUPERADMIN') return fail('Super-admin required.', 403);
      if (!edit && !['suspend', 'restore'].includes(body.action) && (!current.isActive || !before.roleSlugs.includes('customer_support'))) {
        return fail('Choose an active Customer Support officer.', 403);
      }
      if (current.role === 'SUPERADMIN' && current.isActive && (role !== current.role || !active) &&
        await tx.user.count({ where: { role: 'SUPERADMIN', isActive: true } }) <= 1) return fail('Keep an active Super-admin.');

      const email = edit ? body.email.trim().toLowerCase() : current.email;
      const invalidate = !edit || replaceRoles || current.isActive !== active || current.email !== email;
      await tx.user.update({ where: { id, updatedAt: current.updatedAt }, data: {
        role, email, isActive: active,
        ...(edit && { firstName: body.firstName.trim(), lastName: body.lastName.trim() }),
        ...(invalidate && { tokenVersion: { increment: 1 } }),
      } });
      if (replaceRoles) {
        await tx.userRoleAssignment.deleteMany({ where: { userId: id, roleSlug: { in: internal.map(r => r.toLowerCase()) } } });
        await tx.userRoleAssignment.createMany({ data: (body.dual ? staffRoles : [role]).map(r =>
          ({ userId: id, roleSlug: r.toLowerCase(), grantedById: actor.userId })) });
      }
      if (!edit && body.action === 'grantMatching') {
        await tx.supportPaymentDuty.upsert({ where: { userId: id }, create: { userId: id, grantedById: actor.userId }, update: {} });
      } else if (!active || email !== current.email || (replaceRoles && role !== 'CUSTOMER_SUPPORT' && !body.dual) ||
        (!edit && body.action === 'revokeMatching')) {
        await tx.supportPaymentDuty.deleteMany({ where: { userId: id } });
      }
      if (invalidate) await invalidateAccess(tx, id);
      const saved = await tx.user.findUniqueOrThrow({ where: { id }, select: publicAccountFields });
      await tx.accessEvent.create({ data: { actorId: actor.userId, targetId: id, reason,
        action: edit ? 'editAccount' : body.action, before, after: accessSnapshot(saved) } });
      return NextResponse.json(accountView(saved));
    }, { isolationLevel: 'Serializable' });
  } catch (error: any) {
    if (['P2034', 'P2025', 'P2002'].includes(error.code)) return fail('Account conflict. Check the email and reload.', 409);
    return fail('Unable to update access.', 500);
  }
}

export const PUT = (request: Request, context: Context) => change(request, context, true);
export const PATCH = (request: Request, context: Context) => change(request, context, false);
