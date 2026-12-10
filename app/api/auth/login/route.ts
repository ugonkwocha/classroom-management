import { NextRequest, NextResponse } from 'next/server';
import { PrismaClient } from '@prisma/client';
import { AUTH_COOKIE_NAME, verifyPassword } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { authCookieOptions, loginResponse, MFA_CHALLENGE_COOKIE } from '@/lib/auth-response';
import { createMfaChallenge } from '@/lib/mfa';

const prisma = new PrismaClient();

export async function POST(request: NextRequest) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return NextResponse.json({ error: 'JSON required' }, { status: 415 });
  try {
    const limitedResponse = rateLimit(request, {
      keyPrefix: 'auth:login',
      limit: 8,
      windowMs: 15 * 60 * 1000,
    });
    if (limitedResponse) return limitedResponse;

    const body = await request.json();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email and password are required' },
        { status: 400 }
      );
    }

    const user = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });

    if (!user) {
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    if (!user.isActive) {
      return NextResponse.json(
        { error: 'User account is inactive' },
        { status: 401 }
      );
    }

    const isValidPassword = await verifyPassword(password, user.password);

    if (!isValidPassword) {
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    if (user.mfaEnabledAt) {
      const challenge = await createMfaChallenge(user);
      const response = NextResponse.json({ mfaRequired: true }, { headers: { 'Cache-Control': 'no-store' } });
      response.cookies.set({ name: MFA_CHALLENGE_COOKIE, value: challenge, ...authCookieOptions, maxAge: 300 });
      response.cookies.set({ name: AUTH_COOKIE_NAME, value: '', ...authCookieOptions, maxAge: 0 });
      return response;
    }
    return loginResponse(user);
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  } finally {
    await prisma.$disconnect();
  }
}
