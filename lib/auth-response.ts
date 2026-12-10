import { NextResponse } from 'next/server';
import type { User } from '@prisma/client';
import { AUTH_COOKIE_NAME, JWT_MAX_AGE_SECONDS, generateToken } from '@/lib/auth';
import { getUserRoleSlugs } from '@/lib/access-control';
import { mfaDeadline, requiresMfaEnrollment } from '@/lib/mfa-crypto';

export const MFA_CHALLENGE_COOKIE = 'academy_mfa_challenge';
export const authCookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const, path: '/' };

export async function loginResponse(user: User, mfaVerified = false) {
  const roleSlugs = await getUserRoleSlugs(user.id);
  const mfaSetupRequired = requiresMfaEnrollment(roleSlugs, !!user.mfaEnabledAt);
  const token = generateToken(user, { mfaVerified, mfaSetupOnly: mfaSetupRequired });
  const response = NextResponse.json({
    user: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, role: user.role, roleSlugs, mfaSetupRequired,
      mfaEnrollmentDeadline: !user.mfaEnabledAt && roleSlugs.some(role => ['admin', 'superadmin'].includes(role)) ? mfaDeadline() : null },
  }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set({ name: AUTH_COOKIE_NAME, value: token, ...authCookieOptions, maxAge: mfaSetupRequired ? 900 : JWT_MAX_AGE_SECONDS });
  response.cookies.set({ name: MFA_CHALLENGE_COOKIE, value: '', ...authCookieOptions, maxAge: 0 });
  return response;
}
