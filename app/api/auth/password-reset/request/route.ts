import { after, NextRequest, NextResponse } from 'next/server';
import { requestSelfReset } from '@/lib/password-reset-service';
import { rateLimit } from '@/lib/rate-limit';

export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { keyPrefix: 'auth:reset-request', limit: 15, windowMs: 15 * 60_000 });
  if (limited) return limited;
  const body = await request.json().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }

  // Keep database lookup and provider latency out of the public response.
  after(async () => {
    try {
      await requestSelfReset(email);
    } catch {
      console.error('Password reset request failed. Check APP_URL, database and email configuration.');
    }
  });
  return NextResponse.json({ success: true }, { status: 202 });
}
