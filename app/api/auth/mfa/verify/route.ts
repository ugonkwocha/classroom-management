import { NextRequest, NextResponse } from 'next/server';
import { loginResponse, MFA_CHALLENGE_COOKIE } from '@/lib/auth-response';
import { verifyMfaChallenge } from '@/lib/mfa';
import { rateLimit } from '@/lib/rate-limit';

export async function POST(request: NextRequest) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return NextResponse.json({ error: 'JSON required' }, { status: 415 });
  const limited = rateLimit(request, { keyPrefix: 'mfa:verify', limit: 15, windowMs: 15 * 60 * 1000 });
  if (limited) return limited;
  try {
    const body = await request.json();
    const user = await verifyMfaChallenge(request.cookies.get(MFA_CHALLENGE_COOKIE)?.value || '', String(body.code || ''));
    if (!user) return NextResponse.json({ error: 'Invalid, expired, or already-used code. After repeated attempts, wait 15 minutes and sign in again.' }, { status: 400 });
    return loginResponse(user, true);
  } catch {
    return NextResponse.json({ error: 'Verification is unavailable. Please contact your administrator.' }, { status: 503 });
  }
}
