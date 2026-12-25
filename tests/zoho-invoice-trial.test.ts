import { NextRequest } from 'next/server';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { startTrial, syncTrial } from '@/lib/zoho-invoice-trial';
import { GET, POST } from '@/app/api/portal/admissions/zoho/route';

const user = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', () => ({ AUTH_COOKIE_NAME: 'academy_session', getActiveSessionUser: user }));
const stub = vi.fn();
const input = { action: 'connect', organizationId: '475077', organizationName: 'Demo Studio',
  clientId: 'demo-client', clientSecret: 'private-secret', code: 'private-code', confirmed: true };
const grant = { access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600 };
const org = { name: input.organizationName, organization_id: input.organizationId };
const invoice = { invoice_id: '323401', invoice_number: 'TEST-01', customer_name: 'Demo payer', currency_code: 'CAD',
  status: 'paid', balance: 0, total: 455.25, last_payment_date: '2026-12-01', email: 'private@example.invalid' };
const page = (invoices: object[], more = false) => ({ code: 0, invoices, page_context: { has_more_page: more } });
const returns = (response: object) => stub.mockResolvedValueOnce(Response.json(response));
const setup = (organization = org) => {
  returns(grant);
  returns({ code: 0, organization });
};
const origin = 'https://staging.9jacodekids.com';
function request(cookie: string, body?: object, site = origin) {
  return new NextRequest(origin + '/api/portal/admissions/zoho', {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', origin: site,
      cookie: 'academy_session=' + cookie, 'x-forwarded-for': cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe('Private Zoho staging test', () => {
  beforeEach(() => {
    vi.stubEnv('COOLIFY_BRANCH', 'develop');
    vi.stubEnv('ADMISSIONS_REVIEW', '');
    vi.stubGlobal('fetch', stub.mockReset());
    user.mockResolvedValue({ userId: 'one', role: 'SUPERADMIN', exp: Date.now() / 1000 + 7200 });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('uses fixed .com endpoints, scopes every GET and never sends secrets in a URL', async () => {
    setup();
    returns(page([invoice]));
    const session = await startTrial(input);
    expect(stub.mock.calls.map(([url]) => url)).toEqual([
      'https://accounts.zoho.com/oauth/v2/token',
      'https://www.zohoapis.com/invoice/v3/organizations/475077',
      'https://www.zohoapis.com/invoice/v3/invoices?filter_by=Status.Paid&per_page=200&page=1',
    ]);
    expect(stub.mock.calls[0][1].body.get('grant_type')).toBe('authorization_code');
    for (const [, options] of stub.mock.calls.slice(1)) {
      expect(options).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store',
        headers: { 'X-com-zoho-invoice-organizationid': '475077', Authorization: 'Zoho-oauthtoken private-access' } });
    }
    expect(session.view.rows).toEqual([]);
    expect(JSON.stringify(session)).not.toMatch(/Demo payer|TEST-01|private-refresh|private-secret|private-code/);
  });

  it('refuses the academy, refused consent and invalid IDs before contacting Zoho', async () => {
    for (const change of [{ organizationName: '9ja Code Kids Academy' }, { organizationId: '12/345' },
      { organizationName: 'Codebot Technologies Ltd' }, { confirmed: false }]) {
      await expect(startTrial({ ...input, ...change })).rejects.toThrow();
    }
    expect(stub).not.toHaveBeenCalled();
  });

  it('stops before reading invoices if Zoho returns the wrong organisation or academy identity', async () => {
    for (const change of [{ organization_id: '1234' }, { name: 'Another business' },
      { website: 'https://9jacodekids.com' }, { email: 'other@9jacodekids.com' }]) {
      setup({ ...org, ...change });
      await expect(startTrial(input)).rejects.toThrow('Organisation check failed');
    }
    expect(stub.mock.calls.every(([url]) => !url.includes('/invoices?'))).toBe(true);
  });

  it('does not follow a different token domain, broad scopes or a raw OAuth error', async () => {
    for (const change of [{ api_domain: 'https://example.invalid' }, { scope: 'ZohoInvoice.invoices.ALL' },
      { error: 'private-code' }]) {
      returns({ ...grant, ...change });
      await expect(startTrial(input)).rejects.toThrow(/read permissions|fresh one-time code/);
    }
    expect(stub).toHaveBeenCalledTimes(3);
  });

  it('excludes all previous paid pages, deduplicates and finds an older newly paid invoice', async () => {
    setup();
    returns(page([invoice], true));
    returns(page([{ ...invoice, invoice_id: 2 }]));
    const trial = await startTrial(input);
    const paid = { ...invoice, invoice_id: '3', invoice_number: 'TEST-02', date: '2021-01-01' };
    returns(page([invoice, { ...invoice, invoice_id: '2' }, paid], true));
    returns(page([paid, { ...invoice, invoice_id: '4', status: 'partially_paid' },
      { ...invoice, invoice_id: '5', balance: 5 }, { ...invoice, invoice_id: '6', total: 0 }]));
    const view = await syncTrial(trial);
    expect(view.rows).toEqual([{ id: '3', payer: 'Demo payer', number: 'TEST-02', currency: 'CAD',
      total: 455.25, paymentDate: '2026-12-01' }]);
    returns(page([{ ...paid, status: 'void' }]));
    expect((await syncTrial(trial)).rows).toEqual([]);
  });

  it('preserves long numeric identifiers from Zoho and refuses a partial baseline', async () => {
    setup();
    stub.mockResolvedValueOnce(new Response('{"code":0,"invoices":[{"invoice_id":12345678901234567890,"status":"paid"}]}'));
    expect((await startTrial(input)).baseline.has('12345678901234567890')).toBe(true);
    setup();
    returns(page([invoice], true));
    returns({ code: 0 });
    await expect(startTrial(input)).rejects.toThrow('incomplete');
    setup();
    returns(page([{ ...invoice, organization_id: '12' }]));
    await expect(startTrial(input)).rejects.toThrow('identity');
  });

  it('requires staging, an authenticated Super-admin and same-origin submission', async () => {
    vi.stubEnv('COOLIFY_BRANCH', 'main');
    expect((await GET(request('prod'))).status).toBe(404);
    vi.stubEnv('COOLIFY_BRANCH', 'develop');
    user.mockResolvedValueOnce(null);
    expect((await GET(request('anonymous'))).status).toBe(401);
    for (const role of ['ADMIN', 'CUSTOMER_SUPPORT', 'TUTOR', 'PARENT', 'STUDENT', 'SUPERVISOR']) {
      user.mockResolvedValueOnce({ role });
      expect((await POST(request('another', input))).status).toBe(403);
    }
    expect((await POST(request('owner', input, 'https://other.invalid'))).status).toBe(403);
    expect(stub).not.toHaveBeenCalled();
  });

  it('binds to the initiating login and removes all data on disconnect', async () => {
    vi.useFakeTimers();
    setup(); returns(page([]));
    const initial = await POST(request('first', input));
    expect(initial.status).toBe(200);
    expect(initial.headers.get('cache-control')).toContain('no-store');
    expect(await initial.text()).not.toContain('private-');
    expect(await (await GET(request('another'))).json()).toEqual({ view: null });
    expect((await POST(request('another', { action: 'sync' }))).status).toBe(410);
    expect((await POST(request('first', { action: 'sync' }))).status).toBe(429);
    vi.advanceTimersByTime(61000);
    returns(page([invoice]));
    const result = await POST(request('first', { action: 'sync' }));
    expect((await result.json()).view.rows).toHaveLength(1);
    user.mockResolvedValueOnce({ userId: 'two', role: 'SUPERADMIN' });
    expect(await (await GET(request('first'))).json()).toEqual({ view: null });
    await POST(request('first', { action: 'disconnect' }));
    expect(await (await GET(request('first'))).json()).toEqual({ view: null });
  });

  it('drops an expired session and keeps provider failures out of responses', async () => {
    vi.useFakeTimers();
    setup(); returns(page([]));
    expect((await POST(request('expiry', input))).status).toBe(200);
    vi.advanceTimersByTime(3600001);
    expect(await (await GET(request('expiry'))).json()).toEqual({ view: null });
    stub.mockRejectedValueOnce(new Error('private-secret'));
    const response = await POST(request('error', input));
    expect(response.status).toBe(422);
    expect(await response.text()).not.toContain('private-secret');
  });
});
