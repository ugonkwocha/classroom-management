import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_COOKIE_NAME, generateToken } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { GET, POST } from '@/app/api/portal/admissions/zoho/route';

vi.mock(import('@/lib/admissions-review-environment'), async original => ({
  ...await original(), zohoTrialOrganizationDigest: createHash('sha256').update('7654321').digest('hex'),
}));
const origin = 'https://staging.9jacodekids.com';
const input = { action: 'connect', organizationId: '7654321', clientId: 'fictional-client', clientSecret: 'fictional-secret',
  code: 'fictional-code', confirmed: true, remember: true };
const grant = { access_token: 'fictional-access', expires_in: 3600 };
const profile = { code: 0, organization: { name: 'Practice Studio', organization_id: input.organizationId } };
const previous = { invoice_id: '80123456', invoice_number: 'OLD-1', customer_name: 'Earlier payer',
  total: 500, balance: 0, currency_code: 'NGN', status: 'paid' };
const paid = { ...previous, invoice_id: '99123', invoice_number: 'NEW-2', customer_name: 'Current payer' };
const pages = (extra = true) => ({ code: 0, invoices: extra ? [previous, paid] : [previous] });
const stub = vi.fn();
const returns = (data: object, status = 200) => stub.mockResolvedValueOnce(Response.json(data, { status }));
const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);
let owner: Awaited<ReturnType<typeof prisma.user.create>>;
let login = '';
let device = '';
let counter = 0;

function request(body?: object, auth = login, deviceCookie = device) {
  return new NextRequest(origin + '/api/portal/admissions/zoho', { method: body ? 'POST' : 'GET',
    headers: { origin, 'content-type': 'application/json', 'x-forwarded-for': 'drill-' + counter,
      cookie: [AUTH_COOKIE_NAME + '=' + auth, deviceCookie].filter(Boolean).join('; ') },
    body: body && JSON.stringify(body) });
}
const post = (body: object) => POST(request(body));
const status = async () => (await GET(request())).json();
const stored = () => prisma.privateZohoConnection.findUnique({ where: { ownerId: owner.id } });
async function connect() {
  returns({ ...grant, refresh_token: 'fictional-refresh' }); returns(profile);
  const pending = await post(input);
  const { view } = await pending.json();
  expect(view).toMatchObject({ stage: 'confirm', remembered: true });
  expect(JSON.stringify(view)).not.toContain('fictional-');
  expect(await stored()).toBeNull();
  returns(pages(false));
  const response = await post({ action: 'confirm', confirmation: view.confirmation });
  expect(response.status).toBe(200);
  const cookie = response.cookies.getAll()[0];
  expect(cookie).toMatchObject({ secure: true, httpOnly: true, sameSite: 'strict', path: '/', maxAge: 2592000 });
  expect(cookie.name).toMatch(/^__Host-/);
  device = cookie.name + '=' + cookie.value;
  const result = await response.text();
  expect(result).not.toMatch(/fictional-|Earlier payer|OLD-1|80123456/);
  expect(JSON.parse(result).view).toMatchObject({ remembered: true, rows: [] });
  const record = await stored();
  expect(record).not.toBeNull();
  expect(JSON.stringify(record)).not.toMatch(/fictional-|Earlier payer|OLD-1|80123456|7654321/);
  expect(JSON.stringify(record)).not.toContain(cookie.value);
}

describe.skipIf(process.env.ZOHO_INTEGRATION_TESTS !== '1')('Remembered private Zoho connection', () => {
  beforeAll(() => {
    const db = new URL(process.env.DATABASE_URL || '');
    if (db.hostname !== '127.0.0.1' || db.pathname !== '/academy_zoho_test') throw Error('Use only the local Zoho drill database.');
  });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubEnv('COOLIFY_BRANCH', 'develop');
    vi.stubEnv('ADMISSIONS_REVIEW', '');
    vi.stubEnv('MFA_ENFORCE_AFTER', '');
    vi.stubGlobal('fetch', stub.mockReset());
    owner = await prisma.user.create({ data: { email: 'zoho-' + (++counter) + '@example.invalid',
      firstName: 'Test', lastName: 'Owner', password: 'unused', role: 'SUPERADMIN' } });
    login = generateToken(owner);
    device = '';
  });
  afterEach(async () => {
    vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
    await prisma.user.delete({ where: { id: owner.id } });
  });
  afterAll(async () => { await prisma.$disconnect(); });

  it('renews after an hour with a form POST, keeps the original baseline and preserves placements', async () => {
    await connect();
    advance(65000); returns(pages());
    const view = (await (await post({ action: 'sync' })).json()).view;
    expect(view.rows).toHaveLength(1);
    const edit = { action: 'practice', caseKey: view.rows[0].caseKey, journey: 'New parent' };
    const commands = [{ action: 'link' }, { action: 'register', course: 'Scratch 101' },
      { action: 'place', child: 'Ife James', group: 'Mon–Fri · 1 pm' }];
    for (const [revision, command] of commands.entries()) expect((await post({ ...edit, revision, command })).status).toBe(200);
    advance(3600000); returns(grant); returns(profile); returns(pages());
    const response = await post({ action: 'sync' });
    const next = (await response.json()).view;
    expect(next.rows).toHaveLength(1);
    expect(next.rows[0].records[0].state.seats[0].group).toBe('Mon–Fri · 1 pm');
    expect(next.started).toBe(view.started);
    expect(stub.mock.calls[4][0]).toBe('https://accounts.zoho.com/oauth/v2/token');
    expect(Object.fromEntries(new URLSearchParams(stub.mock.calls[4][1].body))).toEqual({
      grant_type: 'refresh_token', refresh_token: 'fictional-refresh', client_id: input.clientId, client_secret: input.clientSecret });
    expect(stub.mock.calls.every(([url]) => !url.includes('fictional-'))).toBe(true);
    expect(JSON.stringify(next)).not.toMatch(/fictional-|Earlier payer/);
    expect(await prisma.admissionsRehearsal.count()).toBe(0);
  });

  it('requires both the same owner and browser, including after a restart and new CMS login', async () => {
    await connect();
    const second = await prisma.user.create({ data: { email: 'other@example.invalid', password: 'unused', firstName: 'Another',
      lastName: 'Person', role: 'SUPERADMIN' } });
    const another = generateToken(second);
    expect((await GET(request(undefined, ''))).status).toBe(401);
    expect((await POST(request({ action: 'resume' }, another))).status).toBe(410);
    expect((await (await GET(request(undefined, another))).json()).view).toBeNull();
    advance(13000);
    login = generateToken(owner);
    expect((await POST(request({ action: 'resume' }, login, ''))).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(3);
    vi.resetModules();
    const restarted = await import('@/app/api/portal/admissions/zoho/route');
    expect(await (await restarted.GET(request())).json()).toEqual({ view: null, resumable: true });
    returns(grant); returns(profile); returns(pages());
    const response = await restarted.POST(request({ action: 'resume' }));
    const result = await response.json();
    expect(result.view.rows.map(r => r.number)).toEqual(['NEW-2']);
    expect(result.view.rows[0].records).toEqual([]);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const disconnected = await restarted.POST(request({ action: 'disconnect' }));
    expect(disconnected.cookies.getAll()[0].maxAge).toBe(0);
    expect(await stored()).toBeNull();
    expect((await post({ action: 'resume' })).status).toBe(410);
  });

  it('keeps credentials through a temporary error, then forgets a revoked refresh grant', async () => {
    await connect();
    advance(3600000); returns({}, 503);
    expect((await post({ action: 'sync' })).status).toBe(422);
    expect(await stored()).not.toBeNull();
    advance(65000); returns({ error: 'invalid_grant', details: 'fictional-secret' });
    const response = await post({ action: 'sync' });
    expect(response.status).toBe(410);
    expect(await response.text()).not.toContain('fictional-secret');
    expect(await stored()).toBeNull();
    expect(await status()).toEqual({ view: null });
  });

  it('rejects a changed organisation during renewal before requesting invoices', async () => {
    await connect();
    advance(3600000); returns(grant); returns({ code: 0, organization: { name: 'Different', organization_id: '123' } });
    expect((await post({ action: 'sync' })).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(5);
    expect(await stored()).toBeNull();
  });

  it('refreshes once on an early 401 and accepts a rotated token only after rechecking the profile', async () => {
    await connect();
    advance(60000);
    returns({}, 401); returns({ ...grant, refresh_token: 'fictional-rotated' }); returns(profile); returns(pages());
    expect((await post({ action: 'sync' })).status).toBe(200);
    advance(3600000);
    returns({ ...grant, scope: 'ZohoInvoice.invoices.ALL' });
    expect((await post({ action: 'sync' })).status).toBe(410);
    expect(new URLSearchParams(stub.mock.calls.at(-1)[1].body).get('refresh_token')).toBe('fictional-rotated');
    expect(await stored()).toBeNull();
  });

  it('refuses persistence without a refresh grant and cancels before any stored credentials or invoices', async () => {
    returns(grant); returns(profile);
    const missing = await post(input);
    expect(missing.status).toBe(422);
    expect(await missing.text()).toContain('refresh token');
    returns({ ...grant, refresh_token: 'fictional-refresh' }); returns(profile);
    expect((await post(input)).status).toBe(200);
    await post({ action: 'disconnect' });
    expect(await stored()).toBeNull();
    expect(stub).toHaveBeenCalledTimes(4);
  });

  it('rejects reuse after the account security version changes', async () => {
    await connect();
    owner = await prisma.user.update({ where: { id: owner.id }, data: { tokenVersion: { increment: 1 } } });
    expect((await GET(request())).status).toBe(401);
    login = generateToken(owner);
    expect((await post({ action: 'resume' })).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(3);
    expect(await stored()).toBeNull();
  });

  it('discards a grant that cannot be authenticated and never sends it to Zoho', async () => {
    await connect();
    await prisma.privateZohoConnection.update({ where: { ownerId: owner.id }, data: { sealed: 'invalid' } });
    advance(3600000);
    expect((await post({ action: 'sync' })).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(3);
    expect(await stored()).toBeNull();
  });

  it('expires an unused connection and never resumes it', async () => {
    await connect();
    advance(31 * 86400000); login = generateToken(owner);
    expect(await status()).toEqual({ view: null });
    expect(await stored()).toBeNull();
  });

  it('does not resurrect a connection disconnected during renewal', async () => {
    await connect();
    advance(3600000);
    stub.mockImplementationOnce(async () => {
      await post({ action: 'disconnect' });
      return Response.json(grant);
    });
    returns(profile);
    expect((await post({ action: 'sync' })).status).toBe(410);
    expect(await stored()).toBeNull();
    expect(stub).toHaveBeenCalledTimes(5);
  });
});
