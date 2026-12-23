import { NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, generateToken, getActiveSessionUser } from '@/lib/auth';
import { authCookieOptions } from '@/lib/auth-response';
import type { UserRole } from '@/types';
import { workspaceHome } from '@/lib/workspaces';

export async function POST(request: Request) {
  const session = await getActiveSessionUser(request);
  if (!session) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return NextResponse.json({ error: 'JSON required' }, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  if (session.role === 'STUDENT' || typeof body?.workspace !== 'string' ||
      !session.roleSlugs.includes(body.workspace) || body.from !== session.role) {
    return NextResponse.json({ error: 'Workspace unavailable. Refresh this page.' }, { status: 403 });
  }
  const role = body.workspace.toUpperCase() as UserRole;
  const maxAge = session.exp - Math.floor(Date.now() / 1000);
  if (maxAge <= 0) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });
  const token = generateToken({ id: session.userId, email: session.email, role, tokenVersion: session.tokenVersion },
    { mfaVerified: session.mfaVerified, expiresAt: session.exp });
  const response = NextResponse.json({ home: workspaceHome(role) }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set({ name: AUTH_COOKIE_NAME, value: token, ...authCookieOptions, maxAge });
  return response;
}
