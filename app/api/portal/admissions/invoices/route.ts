import { NextRequest, NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, getActiveSessionUser } from '@/lib/auth';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import { rateLimit } from '@/lib/rate-limit';
import { PlacementError } from '@/lib/admissions-placement';
import { GuardianPhoneError } from '@/lib/guardian-phone';
import { MISSING_PREPARATION_TEMPLATE_ERROR } from '@/lib/course-email-template-requirements';
import { ReviewError } from '@/lib/admissions-review';
import { editPractice, type CmsResult } from '@/lib/zoho-admissions';
import { cmsAdmissions } from '@/lib/zoho-cms-admissions';
import { RegistrationError } from '@/lib/admission-registration';
import { registrationMatches, enrolRegistration } from '@/lib/registration-invoices';
import { invoiceView } from '@/lib/zoho-placement';
import { ZohoIssue, type TrialView } from '@/lib/zoho-invoice-trial';
import { getBrowser, readTrialSeal, setBrowser, TrialConflict } from '@/lib/zoho-trial-store';
import { activateConnection, changeConnection, connection, currentHints, invoiceAccess, openQueue,
  refreshConnection, sealQueue, validOwner } from '@/lib/zoho-workspace';
import prisma from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (data: object, status = 200) => NextResponse.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
});
const denied = () => reply({ error: 'This invoice queue is unavailable in your current workspace.' }, 403);

async function handle(request: NextRequest) {
  if (!reviewEnabled()) return reply({ error: 'Unavailable' }, 404);
  const actor = await getActiveSessionUser(request);
  if (!actor || !request.cookies.get(AUTH_COOKIE_NAME)?.value) return reply({ error: 'Sign in again.' }, 401);
  if (request.headers.has('authorization') || !hasPermission(actor.role, PERMISSIONS.MANAGE_ADMISSIONS)) return denied();
  const read = request.method === 'GET';
  if (!read) {
    const origin = request.headers.get('origin');
    const local = process.env.ADMISSIONS_REVIEW === 'local' && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin || '') &&
      origin === 'http://' + request.headers.get('host');
    if ((!local && origin !== 'https://staging.9jacodekids.com') || request.headers.get('sec-fetch-site') === 'cross-site' ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/json') return denied();
  }
  let record = await connection();
  const access = await invoiceAccess(actor, record);
  const controller = record && actor.role === 'SUPERADMIN' && actor.userId === record.ownerId;
  if (read && request.nextUrl.searchParams.has('access')) {
    return reply({ configured: !!record && (!!access || actor.role === 'SUPERADMIN'), access: access || undefined,
      resetKey: controller && !validOwner(record) ? record.accessKey : undefined });
  }
  const input = read ? { action: 'view' } : await request.json().catch(() => null);
  const action = input?.action;
  if (!read) {
    const limited = rateLimit(request, { keyPrefix: 'invoice-workspace:' + actor.userId,
      limit: 75, windowMs: 60000 });
    if (limited) return limited;
  }
  if (action === 'activate') {
    if (record || actor.role !== 'SUPERADMIN' || typeof input.shared !== 'boolean' || input.confirmed !== true) return denied();
    const limited = rateLimit(request, { keyPrefix: 'invoice-connect:' + actor.userId, limit: 3, windowMs: 60000 });
    if (limited) return limited;
    const browser = getBrowser(request, actor);
    const sealed = browser && await readTrialSeal(actor, browser);
    if (!sealed) return reply({ error: 'Use the browser that remembers the test business.' }, 409);
    await activateConnection(actor, browser, sealed, input.shared);
    return setBrowser(reply({ changed: true }), actor);
  }
  if (!read && (!record || input.accessKey !== record.accessKey)) return denied();
  if (action === 'disconnect' && controller && input.confirmed === true) {
    await changeConnection(record, null);
    return reply({ changed: true });
  }
  if (!access) return denied();
  if (action === 'visibility') {
    if (!access.owner || typeof input.shared !== 'boolean' || input.confirmed !== true) return denied();
    await changeConnection(record, input.shared);
    return reply({ changed: true });
  }
  const cms = action === 'cms';
  const matches = action === 'registrationMatches';
  const enrol = action === 'registrationEnrol';
  const activation = enrol || (cms && ['enrol', 'intake'].includes(input.command?.kind));
  if (activation && !access.canEnrol) return denied();
  if (cms && input.command?.kind === 'clear' && !access.owner) return denied();
  const manual = action === 'sync' || action === 'lookup';
  if (!read && !cms && !manual && !matches && !enrol && action !== 'practice') return denied();
  if ((manual || action === 'practice') && !access.owner) return denied();
  if (action === 'lookup' && (typeof input.number !== 'string' || !input.number.trim() || input.number.length > 100)) {
    return reply({ error: 'Enter the exact invoice number.' }, 400);
  }
  let foundKey: string | undefined;
  let directory: CmsResult | undefined;
  if (manual) {
    const limited = rateLimit(request, { keyPrefix: 'invoice-check:' + actor.userId, limit: 3, windowMs: 60000 });
    if (limited) return limited;
    if (action === 'sync' && Date.now() - record.checkedAt.getTime() < 30000) {
      return reply({ error: 'The last check was less than 30 seconds ago.' }, 429);
    }
  }
  if (manual || (activation && !record.failure && Date.now() - record.checkedAt.getTime() >= 60000)) {
    foundKey = await refreshConnection(record, action === 'lookup' ? input.number.trim() : undefined);
    record = await connection();
    if (!validOwner(record) || access.accessKey !== record.accessKey) return denied();
  }
  if ((activation || (cms && input.command?.kind === 'place')) &&
    (record.failure || Date.now() > record.nextCheckAt.getTime() + 60000)) {
    return reply({ error: 'Wait for a successful Zoho check before enrolling or placing a learner.' }, 409);
  }
  const data = openQueue(record);
  const before = record;
  const save = async (tx: Parameters<typeof connection>[0]) => {
    if (actor.exp * 1000 <= Date.now()) throw new TrialConflict();
    const fresh = await invoiceAccess(actor, await connection(tx), tx);
    if (!fresh || fresh.accessKey !== access.accessKey || (activation && !fresh.canEnrol)) throw new TrialConflict();
    const written = await tx.admissionsInvoiceConnection.updateMany({ where: { id: before.id, accessKey: before.accessKey,
      revision: before.revision, leaseUntil: null }, data: { sealed: sealQueue(before, data), revision: { increment: 1 } } });
    if (!written.count) throw new TrialConflict();
  };
  if (matches || enrol) {
    const result = await prisma.$transaction(async tx => {
      if (matches) return registrationMatches(tx, data.rows, currentHints(record), input);
      const linked = await enrolRegistration(tx, data.rows, currentHints(record), input, actor.userId);
      await save(tx);
      return linked;
    }, { isolationLevel: enrol ? 'Serializable' : 'RepeatableRead', timeout: 15000 });
    const fresh = await connection();
    const rights = await invoiceAccess(actor, fresh);
    if (!rights || rights.accessKey !== access.accessKey) return denied();
    if (matches && fresh.revision !== before.revision) throw new TrialConflict();
    if (matches && (fresh.failure || Date.now() > fresh.nextCheckAt.getTime() + 60000)) {
      return reply({ invoices: [], prices: [], canEnrol: false, notice: 'Waiting for a successful Zoho check. Ask Admin to check Paid invoices.' });
    }
    return reply({ ...result, canEnrol: rights.canEnrol });
  }
  if (cms) {
    const result = await cmsAdmissions(data.rows, input, actor.userId, save, currentHints(record));
    directory = result.result;
    if (result.changed) record = await connection();
  } else if (action === 'practice') {
    editPractice(data.rows, input);
    await prisma.$transaction(save, { isolationLevel: 'Serializable' });
    record = await connection();
  }
  if (!validOwner(record) || record.accessKey !== access.accessKey) return denied();
  const current = record === before ? data : openQueue(record);
  const view: TrialView = { stage: 'watching', organization: access.owner ? current.organization : 'Staging test business',
    ending: '', remembered: true, started: current.saved.started, checked: record.checkedAt.getTime(),
    nextCheck: record.nextCheckAt.getTime(), expiresAt: actor.exp * 1000,
    rows: current.rows.map(row => ({ ...row, id: row.caseKey, records: access.owner ? row.records : [] })) };
  const projected = await invoiceView(view).catch(() => view);
  // Recheck access after slow provider, WordPress and directory reads.
  const visible = await prisma.admissionsInvoiceConnection.count({ where: { id: record.id, accessKey: access.accessKey,
    owner: { isActive: true, role: 'SUPERADMIN', tokenVersion: record.ownerVersion } } });
  if (!visible) return denied();
  return reply({ view: projected, access, foundKey, directory, failure: record.failure });
}

export async function GET(request: NextRequest) {
  try { return await handle(request); }
  catch (error) {
    if (error instanceof RegistrationError) return reply({ error: error.message }, error.status);
    if (error instanceof TrialConflict || ['P2034', 'P2002'].includes(error?.code)) {
      return reply({ error: 'The queue changed. Refresh and check the saved step before retrying.' }, 409);
    }
    if (error instanceof ReviewError || error instanceof GuardianPhoneError || error instanceof PlacementError ||
      error?.message === MISSING_PREPARATION_TEMPLATE_ERROR) return reply({ error: error.message }, 409);
    if (error instanceof ZohoIssue) return reply({ error: 'Zoho could not verify the test connection. Check its status and try again.' }, 422);
    return reply({ error: 'Admissions could not load the payment. Refresh the queue to check the saved step.' }, 503);
  }
}
export const POST = GET;
