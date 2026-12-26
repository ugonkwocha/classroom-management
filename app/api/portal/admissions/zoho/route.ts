import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { AUTH_COOKIE_NAME, getActiveSessionUser } from '@/lib/auth';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import { rateLimit } from '@/lib/rate-limit';
import { PlacementError } from '@/lib/admissions-placement';
import { MISSING_PREPARATION_TEMPLATE_ERROR } from '@/lib/course-email-template-requirements';
import { GuardianPhoneError } from '@/lib/guardian-phone';
import { ReviewError } from '@/lib/admissions-review';
import { editPractice, type CmsResult } from '@/lib/zoho-admissions';
import { invoiceView } from '@/lib/zoho-placement';
import { cmsAdmissions } from '@/lib/zoho-cms-admissions';
import { refreshTrial, renewTrial, savedPractice, startTrial, verifyOrganization, ZohoAccessExpired, ZohoIssue, type PendingTrial, type Trial } from '@/lib/zoho-invoice-trial';
import { browserSecret, forgetTrial, getBrowser, openTrial, readTrialSeal, rememberTrial, setBrowser, TrialConflict, updateTrial } from '@/lib/zoho-trial-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Live summaries and case keys are login-specific. Only remembered browsers
// save confirmed practice steps in the account's encrypted connection.
type Slot = { trial?: PendingTrial | Trial; device?: string; sealHash?: string; busy: boolean; retryAt: number; timer?: NodeJS.Timeout };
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

// A roster read failure must never turn a committed placement into a failed action.
// Without fresh placement data the queue flags linked payments for review.
async function present(view: Trial['view'] | PendingTrial['view'] | null) {
  return invoiceView(view).catch(() => view);
}

async function run(request: NextRequest) {
  if (!reviewEnabled()) return reply({ error: 'Unavailable' }, 404);
  const actor = await getActiveSessionUser(request);
  const cookie = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!actor || !cookie) return reply({ error: 'Sign in again.' }, 401);
  if (actor.role !== 'SUPERADMIN' || request.headers.has('authorization')) return reply({ error: 'Access denied.' }, 403);
  const key = digest(actor.userId + ':' + cookie);
  if (await prisma.admissionsInvoiceConnection.count()) {
    const legacy = sessions.get(key);
    if (legacy) remove(key, legacy);
    return reply({ error: 'Admissions now manages the connection. Reload the paid invoices tab.' }, 409);
  }
  const browser = getBrowser(request, actor);
  const loginExpiry = actor.exp * 1000;
  let sealed = browser && await readTrialSeal(actor, browser);
  const saved = !!sealed;
  let slot = sessions.get(key);
  if ((slot?.trial && slot.trial.view.expiresAt <= Date.now()) ||
      (slot?.device && (!saved || slot.device !== digest(browser)))) {
    remove(key, slot);
    slot = undefined;
  }
  if (request.method === 'GET') {
    if (saved && (!slot || (slot.sealHash && slot.sealHash !== digest(sealed)))) return reply({ view: null, resumable: true });
    return reply({ view: await present(slot?.trial?.view ?? null) });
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
  const cms = data?.action === 'cms';
  const lookup = data?.action === 'lookup';
  if (!connect && !resume && !confirm && !practice && !cms && !lookup && data?.action !== 'sync') return reply({ error: 'Invalid request.' }, 400);
  if (lookup && (typeof data.number !== 'string' || !data.number.trim() || data.number.length > 100)) {
    return reply({ error: 'Enter the full invoice number.' }, 400);
  }
  const limited = rateLimit(request, { keyPrefix: 'zoho-trial:' + data.action + ':' + actor.userId,
    limit: practice ? 60 : cms ? 45 : lookup ? 3 : connect ? 5 : 8, windowMs: 60000 });
  if (limited) return limited;
  if (slot?.busy || (connect && (slot || saved))) return reply({ error: 'Another tab is connected or checking. Reload this tab.' }, 409);
  if (resume && saved && slot?.device) {
    if (slot.sealHash === digest(sealed)) return reply({ view: await present(slot.trial.view) });
    remove(key, slot);
    slot = undefined;
  }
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
  let directory: CmsResult | undefined;
  let issueBrowser: string | undefined;
  const scheduleExpiry = () => {
    clearTimeout(slot.timer);
    slot.timer = setTimeout(() => remove(key, slot), Math.max(0, slot.trial.view.expiresAt - Date.now()));
    slot.timer.unref();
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
        const initial = await rememberTrial(actor, device, { renewal, baseline: [...trial.baseline], started: trial.view.started });
        if (ended()) {
          await forgetTrial(actor, device);
          return expired();
        }
        issueBrowser = device;
        slot.device = digest(device);
        slot.sealHash = digest(initial);
        trial.view.expiresAt = loginExpiry;
      }
      slot.trial = trial;
      scheduleExpiry();
    } else {
      if (resume) slot.device = digest(browser);
      const stored = slot.device ? openTrial(actor, browser, sealed) : undefined;
      if (stored && slot.sealHash && slot.sealHash !== digest(sealed)) throw new TrialConflict();
      const persist = async () => {
        if (ended()) throw new ZohoIssue('The session ended.');
        sealed = await updateTrial(actor, browser, sealed, stored);
        slot.sealHash = digest(sealed);
        issueBrowser = browser;
      };
      const renew = async (prior?: Trial) => {
        const updated = await renewTrial(stored, loginExpiry, prior);
        await persist();
        return updated;
      };
      if (resume) {
        slot.trial = await renew();
        scheduleExpiry();
      }
      if (!('baseline' in slot.trial)) return reply({ error: 'Confirm the business before checking invoices.' }, 409);
      let trial = slot.trial;
      if (lookup && data.started !== trial.view.started) return reply({ error: 'Reload the current private test.' }, 409);
      if ((!practice && !cms) || trial.view.nextCheck <= Date.now()) {
        const number = lookup ? data.number.trim() : undefined;
        const due = slot.device && trial.accessExpiresAt <= Date.now() + 90000;
        if (due && !resume) trial = await renew(trial);
        let result: Awaited<ReturnType<typeof refreshTrial>>;
        try {
          result = await refreshTrial(trial, number, resume ? stored.practice : undefined);
        } catch (err) {
          if (!(err instanceof ZohoAccessExpired) || !slot.device || due || resume) throw err;
          trial = await renew(trial);
          result = await refreshTrial(trial, number);
        }
        // An incomplete scan throws above. Only a complete scan may retire
        // progress for a missing, changed or no-longer-paid invoice.
        if (stored?.practice?.length) {
          const remaining = savedPractice(result.view.rows);
          if (remaining.length < stored.practice.length) {
            stored.practice = remaining;
            await persist();
          }
        }
        trial.view = result.view;
        slot.trial = trial;
        foundKey = result.foundKey;
      }
      if (ended()) return expired();
      if (practice || cms) {
        // Never mutate the in-memory checkpoint if a shared write rolls back.
        const rows = structuredClone(trial.view.rows);
        let changed = true;
        if (cms) {
          let committedSeal: string | undefined;
          const outcome = await cmsAdmissions(rows, data, actor.userId, async tx => {
            if (ended()) throw new ZohoIssue('The session ended.');
            if (!stored) return;
            stored.practice = savedPractice(rows);
            committedSeal = await updateTrial(actor, browser, sealed, stored, tx);
          }, trial.hints);
          if (committedSeal) {
            slot.sealHash = digest(committedSeal);
            issueBrowser = browser;
          }
          directory = outcome.result;
          changed = outcome.changed;
        } else {
          editPractice(rows, data);
          if (stored) {
            stored.practice = savedPractice(rows);
            await persist();
          }
        }
        if (changed) trial.view.rows = rows;
      }
    }
    if (ended()) return expired();
    const result = reply({ view: await present(slot.trial.view), foundKey, directory });
    return issueBrowser ? setBrowser(result, actor, issueBrowser) : result;
  } catch (err) {
    if (ended()) return expired();
    if (err instanceof TrialConflict) {
      remove(key, slot);
      return reply({ error: 'Your private test changed. Reload to see the latest saved step.', resumable: true }, 409);
    }
    if (cms && ['P2034', 'P2002'].includes(err?.code)) {
      return reply({ error: 'Another change was saved. Refresh and check Enrollments before retrying.', view: await present(slot.trial.view) }, 409);
    }
    if (err instanceof ReviewError || err instanceof GuardianPhoneError || err instanceof PlacementError || err?.message === MISSING_PREPARATION_TEMPLATE_ERROR) return reply({ error: err.message, view: await present(slot.trial.view) }, 409);
    const issue = err instanceof ZohoIssue ? err : new ZohoIssue(practice || cms ?
      'Could not confirm this step was saved. Reload the test before retrying.' : 'Unable to check Zoho. Try again.');
    if (!slot.trial || issue.expired || resume) remove(key, slot);
    else slot.retryAt = Date.now() + 60000;
    if (issue.expired && slot.device && browser) {
      await forgetTrial(actor, browser, sealed);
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
