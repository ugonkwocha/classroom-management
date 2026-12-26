import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, getActiveSessionUser } from '@/lib/auth';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import { rateLimit } from '@/lib/rate-limit';
import { ReviewError } from '@/lib/admissions-review';
import { editPractice } from '@/lib/zoho-admissions';
import { refreshTrial, startTrial, syncTrial, verifyOrganization, ZohoIssue, type PendingTrial, type Trial } from '@/lib/zoho-invoice-trial';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Temporary staging sessions only. Never persist client secrets, codes, refresh
// tokens or invoice data. A restart or a new login requires a new connection.
type Slot = { trial?: PendingTrial | Trial; busy: boolean; retryAt: number; timer?: NodeJS.Timeout };
const sessions = new Map<string, Slot>();
function remove(key: string, slot: Slot) {
  if (sessions.get(key) !== slot) return;
  clearTimeout(slot.timer);
  sessions.delete(key);
}
const reply = (data: object, status = 200) => NextResponse.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
});

async function run(request: NextRequest) {
  if (!reviewEnabled()) return reply({ error: 'Unavailable' }, 404);
  const actor = await getActiveSessionUser(request);
  const cookie = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!actor || !cookie) return reply({ error: 'Sign in again.' }, 401);
  if (actor.role !== 'SUPERADMIN' || request.headers.has('authorization')) return reply({ error: 'Access denied.' }, 403);
  const key = createHash('sha256').update(actor.userId + ':' + cookie).digest('hex');
  let slot = sessions.get(key);
  if (slot?.trial && slot.trial.view.expiresAt <= Date.now()) {
    remove(key, slot);
    slot = undefined;
  }
  if (request.method === 'GET') return reply({ view: slot?.trial?.view ?? null });

  const origin = request.headers.get('origin');
  // The disposable Next server normalises its own loopback URL to localhost.
  const local = process.env.ADMISSIONS_REVIEW === 'local' && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin ?? '') &&
    origin === 'http://' + request.headers.get('host');
  if ((!local && origin !== 'https://staging.9jacodekids.com') ||
      request.headers.get('sec-fetch-site') === 'cross-site' ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({ error: 'Invalid request.' }, 403);
  const data = await request.json().catch(() => null);
  if (data?.action === 'disconnect') {
    if (slot) remove(key, slot);
    return reply({ view: null });
  }
  const connect = data?.action === 'connect';
  const confirm = data?.action === 'confirm';
  const practice = data?.action === 'practice';
  const lookup = data?.action === 'lookup';
  if (!connect && !confirm && !practice && !lookup && data?.action !== 'sync') return reply({ error: 'Invalid request.' }, 400);
  if (lookup && (typeof data.number !== 'string' || !data.number.trim() || data.number.length > 100)) {
    return reply({ error: 'Enter the full invoice number.' }, 400);
  }
  const limited = rateLimit(request, { keyPrefix: 'zoho-trial:' + data.action + ':' + actor.userId,
    limit: practice ? 60 : lookup ? 3 : connect ? 5 : 8, windowMs: 60000 });
  if (limited) return limited;
  if (slot?.busy || (connect && slot)) return reply({ error: 'Another tab is connected or checking. Reload this tab.' }, 409);
  if (!connect && !slot) return reply({ view: null, error: 'This test session ended. Connect again.' }, 410);
  if (slot?.trial && (slot.retryAt > Date.now() ||
      (slot.trial.view.stage === 'watching' && data.action === 'sync' && slot.trial.view.checked + 15000 > Date.now()))) {
    return reply({ error: 'Wait before checking Zoho again.' }, 429);
  }
  slot ??= { busy: false, retryAt: 0 };
  slot.busy = true;
  sessions.set(key, slot);
  const ended = () => sessions.get(key) !== slot || (slot.trial && slot.trial.view.expiresAt <= Date.now());
  const expired = () => {
    remove(key, slot);
    return reply({ view: null, error: 'The test ended.' }, 410);
  };
  let foundKey: string | undefined;
  try {
    if (connect) {
      slot.trial = await verifyOrganization(data);
      slot.trial.view.expiresAt = Math.min(slot.trial.view.expiresAt, actor.exp * 1000);
      slot.timer = setTimeout(() => remove(key, slot), Math.max(0, slot.trial.view.expiresAt - Date.now()));
      slot.timer.unref();
    } else if (confirm) {
      if ('baseline' in slot.trial || data.confirmation !== slot.trial.view.confirmation) {
        return reply({ error: 'This confirmation has changed. Reload and verify the business again.' }, 409);
      }
      slot.trial = await startTrial(slot.trial, data.confirmation);
    } else {
      if (!('baseline' in slot.trial)) return reply({ error: 'Confirm the business before checking invoices.' }, 409);
      if (practice) {
        if (slot.trial.view.nextCheck <= Date.now()) slot.trial.view = await syncTrial(slot.trial);
        if (ended()) return expired();
        editPractice(slot.trial.view.rows, data);
      } else if (lookup) {
        if (data.started !== slot.trial.view.started) return reply({ error: 'Reload the current private test.' }, 409);
        const result = await refreshTrial(slot.trial, data.number.trim());
        slot.trial.view = result.view;
        foundKey = result.foundKey;
      } else {
        slot.trial.view = await syncTrial(slot.trial);
      }
    }
    if (ended()) return expired();
    return reply({ view: slot.trial.view, foundKey });
  } catch (err) {
    if (ended()) return expired();
    if (err instanceof ReviewError) return reply({ error: err.message, view: slot.trial.view }, 409);
    const issue = err instanceof ZohoIssue ? err : new ZohoIssue('Unable to check Zoho. Try again.');
    if (!slot.trial || issue.expired) remove(key, slot);
    else slot.retryAt = Date.now() + 60000;
    return reply({ error: issue.message }, issue.expired && !connect ? 410 : 422);
  } finally {
    slot.busy = false;
  }
}

export async function GET(request: NextRequest) {
  try { return await run(request); }
  catch { return reply({ error: 'Zoho test unavailable.' }, 503); }
}
export const POST = GET;
