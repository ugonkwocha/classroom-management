import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME } from '@/lib/auth';
import { authCookieOptions, MFA_CHALLENGE_COOKIE } from '@/lib/auth-response';
import prisma from '@/lib/prisma';
import { hashOpaqueToken } from '@/lib/mfa-crypto';

export async function POST(request: NextRequest) {
  const challenge = request.cookies.get(MFA_CHALLENGE_COOKIE)?.value;
  if (challenge && /^[a-f0-9]{64}$/.test(challenge)) {
    await prisma.mfaChallenge.deleteMany({ where: { tokenHash: hashOpaqueToken(challenge) } });
  }
  const response = NextResponse.json({ success: true });
  response.cookies.set({ name: MFA_CHALLENGE_COOKIE, value: '', ...authCookieOptions, maxAge: 0 });

  response.cookies.set({
    name: AUTH_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 0,
  });

  return response;
}
