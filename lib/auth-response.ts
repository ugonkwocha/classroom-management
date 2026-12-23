import { availableWorkspaces } from './workspaces';
import { NextResponse } from 'next/server';
import type { User } from '@prisma/client';
import { AUTH_COOKIE_NAME, JWT_MAX_AGE_SECONDS, generateToken } from '@/lib/auth';
import { getUserRoleSlugs } from '@/lib/access-control';
import { due, enrollmentDeadline } from '@/lib/mfa-policy';

export const MFA_CHALLENGE_COOKIE = 'academy_mfa_challenge';
export const authCookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const, path: '/' };

export async function loginResponse(user: User, mfaVerified = false) {
  const roleSlugs = await getUserRoleSlugs(user.id);
  const mfaEnrollmentDeadline = user.mfaEnabledAt ? null : await enrollmentDeadline(roleSlugs);
  const mfaSetupRequired = due(mfaEnrollmentDeadline);
  const token = generateToken(user, { mfaVerified, mfaSetupOnly: mfaSetupRequired });
  const response = NextResponse.json({
    user: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, role: user.role, roleSlugs: availableWorkspaces(user.role, roleSlugs), mfaSetupRequired,
      mfaEnrollmentDeadline, mfaEnabledAt: user.mfaEnabledAt },
  }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set({ name: AUTH_COOKIE_NAME, value: token, ...authCookieOptions, maxAge: mfaSetupRequired ? 900 : JWT_MAX_AGE_SECONDS });
  response.cookies.set({ name: MFA_CHALLENGE_COOKIE, value: '', ...authCookieOptions, maxAge: 0 });
  return response;
}
