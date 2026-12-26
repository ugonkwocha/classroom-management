import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, getActiveSessionUser } from '@/lib/auth';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import { rateLimit } from '@/lib/rate-limit';
import { ReviewError } from '@/lib/admissions-review';
import { editPractice } from '@/lib/zoho-admissions';
import { refreshTrial, renewTrial, startTrial, verifyOrganization, ZohoAccessExpired, ZohoIssue, type PendingTrial, type Trial } from '@/lib/zoho-invoice-trial';
import { browserSecret, forgetTrial, getBrowser, hasTrial, loadTrial, rememberTrial, setBrowser, updateTrial } from '@/lib/zoho-trial-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Invoice details and practice remain in the active login's memory, including
// when a browser has permission to renew the connection after the login ends.
type Slot = { trial?: PendingTrial | Trial; device?: string; busy: boolean; retryAt: number; timer?: NodeJS.Timeout };
const sessions = new Map<string, Slot>();
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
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
  const key = digest(actor.userId + ':' + cookie);
  const browser = getBrowser(request, actor);
  const loginExpiry = actor.exp * 1000;
  const saved = !!browser && await hasTrial(actor, browser);
  let slot = sessions.get(key);
  if ((slot?.trial && slot.trial.view.expiresAt <= Date.now()) ||
      (slot?.device && (!saved || slot.device !== digest(browser)))) {
    remove(key, slot);
    slot = undefined;
  }
  if (request.method === 'GET') {
    if (!slot && saved) return reply({ view: null, resumable: true });
    return reply({ view: slot?.trial?.view ?? null });
  }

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
    if (browser) {
      await forgetTrial(actor, browser);
      for (const [id, other] of sessions) if (other.device === digest(browser)) remove(id, other);
      return setBrowser(reply({ view: null }), actor);
    }
    return reply({ view: null });
  }
  const connect = data?.action === 'connect';
  const resume = data?.action === 'resume';
  const confirm = data?.action === 'confirm';
  const practice = data?.action === 'practice';
  const lookup = data?.action === 'lookup';
  if (!connect && !resume && !confirm && !practice && !lookup && data?.action !== 'sync') return reply({ error: 'Invalid request.' }, 400);
  if (lookup && (typeof data.number !== 'string' || !data.number.trim() || data.number.length > 100)) {
    return reply({ error: 'Enter the full invoice number.' }, 400);
  }
  const limited = rateLimit(request, { keyPrefix: 'zoho-trial:' + data.action + ':' + actor.userId,
    limit: practice ? 60 : lookup ? 3 : connect ? 5 : 8, windowMs: 60000 });
  if (limited) return limited;
  if (slot?.busy || (connect && (slot || saved))) return reply({ error: 'Another tab is connected or checking. Reload this tab.' }, 409);
  if (resume && saved && slot?.device) return reply({ view: slot.trial.view });
  if (resume && (!saved || slot)) return reply({ error: 'No saved connection for this browser.' }, 410);
  if (!connect && !resume && !slot) return reply({ view: null, resumable: saved,
    error: saved ? 'Reload to resume your saved connection.' : 'This test session ended. Connect again.' }, 410);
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
  let issueBrowser: string | undefined;
  const scheduleExpiry = () => {
    clearTimeout(slot.timer);
    slot.timer = setTimeout(() => remove(key, slot), Math.max(0, slot.trial.view.expiresAt - Date.now()));
    slot.timer.unref();
  };
  const renew = async (prior?: Trial) => {
    const stored = await loadTrial(actor, browser);
    const updated = await renewTrial(stored, loginExpiry, prior);
    if (ended()) throw new ZohoIssue('The session ended.');
    await updateTrial(actor, browser, stored);
    issueBrowser = browser;
    return updated;
  };
  try {
    if (connect) {
      slot.trial = await verifyOrganization(data);
      slot.trial.view.expiresAt = Math.min(slot.trial.view.expiresAt, loginExpiry);
      scheduleExpiry();
    } else if (confirm) {
      if ('baseline' in slot.trial || data.confirmation !== slot.trial.view.confirmation) {
        return reply({ error: 'This confirmation has changed. Reload and verify the business again.' }, 409);
      }
      const { renewal } = slot.trial;
      const trial = await startTrial(slot.trial, data.confirmation);
      if (ended()) return expired();
      if (renewal) {
        const device = browserSecret();
        await rememberTrial(actor, device, { renewal, baseline: [...trial.baseline], started: trial.view.started });
        if (ended()) {
          await forgetTrial(actor, device);
          return expired();
        }
        issueBrowser = device;
        slot.device = digest(device);
        trial.view.expiresAt = loginExpiry;
      }
      slot.trial = trial;
      scheduleExpiry();
    } else {
      if (resume) {
        slot.device = digest(browser);
        slot.trial = await renew();
        scheduleExpiry();
      }
      if (!('baseline' in slot.trial)) return reply({ error: 'Confirm the business before checking invoices.' }, 409);
      let trial = slot.trial;
      if (lookup && data.started !== trial.view.started) return reply({ error: 'Reload the current private test.' }, 409);
      if (!practice || trial.view.nextCheck <= Date.now()) {
        const number = lookup ? data.number.trim() : undefined;
        const due = slot.device && trial.accessExpiresAt <= Date.now() + 90000;
        if (due && !resume) trial = await renew(trial);
        let result: Awaited<ReturnType<typeof refreshTrial>>;
        try {
          result = await refreshTrial(trial, number);
        } catch (err) {
          if (!(err instanceof ZohoAccessExpired) || !slot.device || due || resume) throw err;
          trial = await renew(trial);
          result = await refreshTrial(trial, number);
        }
        trial.view = result.view;
        slot.trial = trial;
        foundKey = result.foundKey;
      }
      if (ended()) return expired();
      if (practice) editPractice(trial.view.rows, data);
    }
    if (ended()) return expired();
    const result = reply({ view: slot.trial.view, foundKey });
    return issueBrowser ? setBrowser(result, actor, issueBrowser) : result;
  } catch (err) {
    if (ended()) return expired();
    if (err instanceof ReviewError) return reply({ error: err.message, view: slot.trial.view }, 409);
    const issue = err instanceof ZohoIssue ? err : new ZohoIssue('Unable to check Zoho. Try again.');
    if (!slot.trial || issue.expired || resume) remove(key, slot);
    else slot.retryAt = Date.now() + 60000;
    if (issue.expired && slot.device && browser) {
      await forgetTrial(actor, browser);
      return setBrowser(reply({ view: null, error: issue.message }, 410), actor);
    }
    if (resume) return reply({ error: issue.message, resumable: true }, 422);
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
