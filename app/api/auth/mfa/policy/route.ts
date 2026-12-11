import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser, verifyPassword } from '@/lib/auth';
import { environmentDeadline, managedRoles } from '@/lib/mfa-policy';
import { mfaKey } from '@/lib/mfa-crypto';
import { auditMfa, withMfaUser } from '@/lib/mfa';
import { rateLimit } from '@/lib/rate-limit';

const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

async function settings() {
  const roles = await prisma.role.findMany({
    where: { slug: { in: managedRoles } },
    select: { slug: true, label: true, mfaRequiredAt: true, updatedAt: true },
  });
  return NextResponse.json(managedRoles.flatMap(slug => roles.filter(role => role.slug === slug)
    .map(role => ({ ...role, baseline: environmentDeadline([slug]) }))), { headers: { 'Cache-Control': 'no-store' } });
}

export async function GET(request: NextRequest) {
  const session = await getActiveSessionUser(request);
  if (session?.role !== 'SUPERADMIN') return error('Superadmin access required', 403);
  return settings();
}

export async function PUT(request: NextRequest) {
  const session = await getActiveSessionUser(request);
  if (session?.role !== 'SUPERADMIN' || !session.mfaVerified) return error('Sign in as a superadmin with 2FA enabled.', 403);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return error('JSON required', 415);
  const limited = rateLimit(request, { keyPrefix: 'mfa:policy:' + session.userId, limit: 12, windowMs: 900000 });
  if (limited) return limited;
  const body = await request.json().catch(() => null);
  if (!managedRoles.includes(body?.slug) || typeof body.password !== 'string' || typeof body.updatedAt !== 'string') return error('Invalid role or request');
  const { slug, deadline, password, updatedAt } = body;
  if (deadline !== null && (typeof deadline !== 'string' || !Number.isFinite(Date.parse(deadline)) || new Date(deadline).toISOString() !== deadline)) return error('Choose a valid deadline');
  const baseline = environmentDeadline([slug]);
  if (baseline && deadline && deadline > baseline) return error('This would postpone the Coolify deadline.');
  try { mfaKey(); } catch { return error('Configure the MFA encryption key before changing requirements.', 503); }
  const failure = await withMfaUser(session.userId, async (tx, user) => {
    if (user.role !== 'SUPERADMIN' || !user.mfaEnabledAt || user.tokenVersion !== session.tokenVersion || !await verifyPassword(password, user.password)) return error('Confirm your current password and sign-in status.', 403);
    const version = new Date(updatedAt);
    if (!Number.isFinite(version.getTime())) return error('Invalid settings version');
    const result = await tx.role.updateMany({ where: { slug, updatedAt: version }, data: { mfaRequiredAt: deadline ? new Date(deadline) : null } });
    if (!result.count) return error('Settings changed. Reload and try again.', 409);
    await auditMfa(tx, user.id, '2FA policy: ' + slug + ' from ' + (deadline || baseline || 'optional'));
    return null;
  });
  return failure || settings();
}
