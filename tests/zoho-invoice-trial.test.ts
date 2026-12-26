import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { refreshTrial, startTrial, syncTrial, verifyOrganization } from '@/lib/zoho-invoice-trial';
import { GET, POST } from '@/app/api/portal/admissions/zoho/route';

// The isolated one-hour client suite has no central connection. Full
// transfer, sync and permissions are exercised by the PostgreSQL suite.
vi.mock('@/lib/prisma', () => ({ default: { admissionsInvoiceConnection: { count: async () => 0 } } }));
const user = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', () => ({ AUTH_COOKIE_NAME: 'academy_session', getActiveSessionUser: user }));
// Exercise the real ID check with a fictional organisation instead of recording the owner's ID.
vi.mock(import('@/lib/admissions-review-environment'), async importOriginal => ({
  ...await importOriginal(),
  zohoTrialOrganizationDigest: createHash('sha256').update('475077').digest('hex'),
}));
const stub = vi.fn();
const input = { action: 'connect', organizationId: '475077',
  clientId: 'demo-client', clientSecret: 'private-secret', code: 'private-code', confirmed: true };
const grant = { access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600 };
const org = { name: 'Demo Studio', organization_id: input.organizationId };
const invoice = { invoice_id: '323401', invoice_number: 'TEST-01', customer_name: 'Demo payer', currency_code: 'CAD',
  status: 'paid', balance: 0, total: 455.25, last_payment_date: '2026-12-01', email: 'private@example.invalid' };
const page = (invoices: object[], more = false) => ({ code: 0, invoices, page_context: { has_more_page: more } });
const returns = (response: object) => stub.mockResolvedValueOnce(Response.json(response));
const setup = (organization = org) => {
  returns(grant);
  returns({ code: 0, organization });
};
async function connectAndConfirm(fields: Record<string, unknown>) {
  const pending = await verifyOrganization(fields);
  return startTrial(pending, pending.view.confirmation);
}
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
    const session = await connectAndConfirm(input);
    expect(stub.mock.calls.map(([url]) => url)).toEqual([
      'https://accounts.zoho.com/oauth/v2/token',
      'https://www.zohoapis.com/invoice/v3/organizations/475077',
      'https://www.zohoapis.com/invoice/v3/invoices?filter_by=Status.Paid&per_page=200&page=1',
    ]);
    const post = stub.mock.calls[0][1];
    expect(post.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(post.body))).toEqual({
      grant_type: 'authorization_code', client_id: input.clientId, client_secret: input.clientSecret, code: input.code,
    });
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
      await expect(connectAndConfirm({ ...input, ...change })).rejects.toThrow();
    }
    expect(stub).not.toHaveBeenCalled();
  });

  it('rejects an unapproved full ID even with the same ending before sending any credentials', async () => {
    for (const organizationId of ['5077', '485077', '475078']) {
      const response = await POST(request('unapproved', { ...input, organizationId,
        zohoTrialOrganizationDigest: createHash('sha256').update(organizationId).digest('hex') }));
      expect(response.status).toBe(422);
      expect((await response.json()).error).toContain('not approved');
    }
    expect(stub).not.toHaveBeenCalled();
    expect(await (await GET(request('unapproved'))).json()).toEqual({ view: null });
  });

  it('allows a shared academy contact only for the approved ID and keeps the invoice read bound to it', async () => {
    const shared = { ...org, email: 'other@9jacodekids.com' };
    setup(shared);
    const result = await POST(request('shared', input));
    expect(result.status).toBe(200);
    const { view } = await result.json();
    expect(view).toMatchObject({ stage: 'confirm', organization: org.name, ending: '5077' });
    expect(JSON.stringify(view)).not.toContain(shared.email);
    expect(stub).toHaveBeenCalledTimes(2);
    returns(page([]));
    const confirmed = await POST(request('shared', { action: 'confirm', confirmation: view.confirmation,
      organizationId: '485077' }));
    expect((await confirmed.json()).view.stage).toBe('watching');
    expect(stub.mock.calls[2][1].headers['X-com-zoho-invoice-organizationid']).toBe(input.organizationId);
    await POST(request('shared', { action: 'disconnect' }));
  });

  it.each([
    [{ organization_id: '1234' }, 'different organisation ID'],
    [{ organization_id: '485077', email: 'other@9jacodekids.com' }, 'different organisation ID'],
    [{ organization_id: '' }, 'usable organisation ID'],
    [{ name: '' }, 'did not return an organisation name'],
    [{ name: '9jaCodeKids Academy' }, 'business name'],
    [{ name: 'Codebot Technologies Ltd' }, 'business name'],
    [{ is_org_active: false }, 'inactive'],
    [{ website: 'https://9jacodekids.com' }, 'website'],
  ] as const)('stops before requesting invoices for %o', async (change, reason) => {
    setup({ ...org, ...change });
    await expect(verifyOrganization(input)).rejects.toThrow(reason);
    expect(stub).toHaveBeenCalledTimes(2);
    expect(stub.mock.calls.every(([url]) => !url.includes('/invoices?'))).toBe(true);
  });

  it('uses the verified Zoho name and requires an explicit confirmation bound to that lookup', async () => {
    setup({ ...org, name: 'Demo Studio Ltd.' });
    const pending = await verifyOrganization({ ...input, organizationName: 'Demo Studio' });
    expect(pending.view).toMatchObject({ stage: 'confirm', organization: 'Demo Studio Ltd.', ending: '5077' });
    expect(pending.view).not.toHaveProperty('rows');
    await expect(startTrial(pending, 'wrong')).rejects.toThrow('confirmation');
    await expect(startTrial(pending, undefined)).rejects.toThrow('confirmation');
    expect(stub).toHaveBeenCalledTimes(2);
    returns(page([invoice]));
    const watching = await startTrial(pending, pending.view.confirmation);
    expect(watching.view.stage).toBe('watching');
    expect(watching.view).not.toHaveProperty('confirmation');
    expect(watching.baseline.size).toBe(1);
  });

  it('cancels without asking for invoices and blocks confirmation from a stale tab', async () => {
    setup();
    const { view } = await (await POST(request('cancel', input))).json();
    expect(view.stage).toBe('confirm');
    expect((await POST(request('cancel', { action: 'sync' }))).status).toBe(409);
    await POST(request('cancel', { action: 'disconnect' }));
    const proceed = { action: 'confirm', confirmation: view.confirmation };
    expect((await POST(request('cancel', proceed))).status).toBe(410);
    setup();
    await POST(request('cancel', input));
    expect((await POST(request('cancel', proceed))).status).toBe(409);
    expect(stub).toHaveBeenCalledTimes(4);
    await POST(request('cancel', { action: 'disconnect' }));
  });

  it('does not follow a different token domain, broad scopes or a raw OAuth error', async () => {
    for (const change of [{ api_domain: 'https://example.invalid' }, { scope: 'ZohoInvoice.invoices.ALL' },
      { error: 'private-code' }]) {
      returns({ ...grant, ...change });
      await expect(connectAndConfirm(input)).rejects.toThrow(/read permissions|unexpected API domain|usable access token/);
    }
    expect(stub).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['invalid_code', 200, 'rejected the one-time code'],
    ['invalid_client_secret', 401, 'rejected the client secret'],
    ['invalid_client', 400, 'recognise the Client ID'],
    ['invalid_scope', 200, 'rejected the permissions'],
    ['invalid_redirect_uri', 400, 'expected a redirect URL'],
    ['access_denied', 403, 'denied access'],
    ['invalid_request', 400, 'request format'],
    ['private-error', 200, 'usable access token'],
  ] as const)('explains %s without disclosing the OAuth response or reading invoices', async (error, status, explanation) => {
    stub.mockResolvedValueOnce(Response.json({ error, error_description: input.clientSecret, code: input.code }, { status }));
    const response = await POST(request('grant-' + error, input));
    expect(response.status).toBe(422);
    const message = await response.text();
    expect(message).toContain(explanation);
    expect(message).not.toContain('private-');
    expect(stub).toHaveBeenCalledTimes(1);
  });

  it('rejects duplicate values, pasted scopes and embedded whitespace without consuming a code', async () => {
    for (const code of [input.clientId, input.clientSecret, 'ZohoInvoice.invoices.READ', 'code\nmore', 'a\u200Bb']) {
      await expect(connectAndConfirm({ ...input, code })).rejects.toThrow('one-time code');
    }
    expect(stub).not.toHaveBeenCalled();
  });

  it.each(['https://api.zoho.com', 'https://www.zohoapis.com/'])('accepts %s but keeps invoice reads on the fixed host', async domain => {
    returns({ ...grant, api_domain: domain });
    returns({ code: 0, organization: org });
    returns(page([]));
    const session = await connectAndConfirm({ ...input, clientSecret: '  secret+test&chars=123  ' });
    expect(new URLSearchParams(stub.mock.calls[0][1].body).get('client_secret')).toBe('secret+test&chars=123');
    expect(stub.mock.calls.slice(1).every(([url]) => new URL(url).hostname === 'www.zohoapis.com')).toBe(true);
    expect(session.view.rows).toEqual([]);
  });

  it('excludes all previous paid pages, deduplicates and finds an older newly paid invoice', async () => {
    setup();
    returns(page([invoice], true));
    returns(page([{ ...invoice, invoice_id: 2 }]));
    const trial = await connectAndConfirm(input);
    const paid = { ...invoice, invoice_id: '3', invoice_number: 'TEST-02', date: '2021-01-01' };
    returns(page([invoice, { ...invoice, invoice_id: '2' }, paid], true));
    returns(page([paid, { ...invoice, invoice_id: '4', status: 'partially_paid' },
      { ...invoice, invoice_id: '5', balance: 5 }, { ...invoice, invoice_id: '6', total: 0 }]));
    const view = await syncTrial(trial);
    expect(view.rows).toEqual([{ id: '3', payer: 'Demo payer', number: 'TEST-02', currency: 'CAD',
      total: 455.25, paymentDate: '2026-12-01', caseKey: expect.any(String), records: [] }]);
    returns(page([{ ...paid, status: 'void' }]));
    expect((await syncTrial(trial)).rows).toEqual([]);
  });

  it('preserves long numeric identifiers from Zoho and refuses a partial baseline', async () => {
    setup();
    stub.mockResolvedValueOnce(new Response('{"code":0,"invoices":[{"invoice_id":12345678901234567890,"status":"paid"}]}'));
    expect((await connectAndConfirm(input)).baseline.has('12345678901234567890')).toBe(true);
    setup();
    returns(page([invoice], true));
    returns({ code: 0 });
    await expect(connectAndConfirm(input)).rejects.toThrow('incomplete');
    setup();
    returns(page([{ ...invoice, organization_id: '12' }]));
    await expect(connectAndConfirm(input)).rejects.toThrow('identity');
  });

  it('includes a single earlier invoice by exact number only, without exposing other paid records', async () => {
    const other = { ...invoice, invoice_id: '2', invoice_number: 'TEST-010', customer_name: 'Unrelated' };
    const unsettled = { ...invoice, invoice_id: '3', invoice_number: 'OPEN', balance: 5 };
    const all = page([invoice, other, unsettled]);
    setup(); returns(all);
    const trial = await connectAndConfirm(input);
    expect(trial.view.rows).toEqual([]);
    for (const number of ['TEST-', 'TEST-0', '*', 'OPEN']) {
      returns(all);
      const result = await refreshTrial(trial, number);
      expect(result.foundKey).toBeUndefined();
      expect(result.view.rows).toEqual([]);
    }
    returns(page([invoice], true));
    returns(page([{ ...other, invoice_number: invoice.invoice_number }]));
    expect((await refreshTrial(trial, invoice.invoice_number)).view.rows).toEqual([]);
    returns(page([other], true)); returns(page([invoice, invoice]));
    const { view, foundKey } = await refreshTrial(trial, invoice.invoice_number);
    expect(foundKey).toEqual(expect.any(String));
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]).toMatchObject({ caseKey: foundKey, number: invoice.invoice_number });
    expect(JSON.stringify(view)).not.toMatch(/Unrelated|TEST-010|private@/);
    trial.view = view;
    returns(all);
    expect((await syncTrial(trial)).rows).toEqual(view.rows);
    expect(stub.mock.calls.every(([url]) => !url.includes('TEST-'))).toBe(true);
  });

  it('keeps the private workflow inside the originating connection and blocks invalid, stale or foreign edits', async () => {
    vi.useFakeTimers();
    const owner = 'practice';
    const submit = (body: object, cookie = owner) => POST(request(cookie, body));
    const read = async (cookie = owner) => (await (await GET(request(cookie))).json()).view;
    setup(); returns(page([invoice]));
    const pending = (await (await submit(input)).json()).view;
    const lookup = { action: 'lookup', number: invoice.invoice_number, started: 1 };
    expect((await submit(lookup)).status).toBe(409);
    expect((await submit({ action: 'practice' })).status).toBe(409);
    const confirm = { action: 'confirm', confirmation: pending.confirmation };
    const initial = (await (await submit(confirm)).json()).view;
    expect((await submit(lookup)).status).toBe(409);
    returns(page([invoice]));
    const match = await (await submit({ ...lookup, started: initial.started })).json();
    const edit = { action: 'practice', caseKey: match.foundKey, journey: 'New parent', revision: 0,
      command: { action: 'link' } };
    expect(edit.caseKey).toEqual(expect.any(String));
    expect((await submit(edit, 'other-login')).status).toBe(410);
    expect(await read('other-login')).toBeNull();
    user.mockResolvedValueOnce({ userId: 'two', role: 'SUPERADMIN' });
    expect((await submit(edit)).status).toBe(410);
    user.mockResolvedValueOnce({ userId: 'one', role: 'CUSTOMER_SUPPORT' });
    expect((await submit(edit)).status).toBe(403);
    for (const patch of [{ caseKey: invoice.invoice_id }, { journey: 'Unknown' }, { command: { action: 'register', course: 'Python 101' } }]) {
      expect((await submit({ ...edit, ...patch })).status).toBe(409);
    }
    expect((await read()).rows[0].records).toEqual([]);
    expect((await submit({ ...edit, total: 99, payer: 'forged', id: 'INV-5022' })).status).toBe(200);
    expect((await submit(edit)).status).toBe(409);
    expect((await submit({ ...edit, revision: 1, command: { action: 'register', course: 'Python 101' } })).status).toBe(200);
    expect((await submit({ ...edit, revision: 2, command: { action: 'place', child: 'Ife James', group: 'Mon–Fri · 10 am' } })).status).toBe(200);
    const placed = (await read()).rows[0];
    expect(placed).toMatchObject({ total: invoice.total, currency: 'CAD', payer: invoice.customer_name,
      records: [{ revision: 3, state: { seats: [{ group: 'Mon–Fri · 10 am' }] } }] });
    expect(placed.records[0].history[0].event).toContain('email simulated');
    expect(stub).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(61000); returns(page([invoice]));
    expect((await submit({ action: 'sync' })).status).toBe(200);
    expect((await read()).rows[0]).toEqual(placed);
    vi.advanceTimersByTime(61000); returns(page([{ ...invoice, total: 12 }]));
    expect((await submit({ ...edit, revision: 3, command: { action: 'reset' } })).status).toBe(409);
    const changed = (await read()).rows[0];
    expect(changed.records).toEqual([]);
    expect(changed.caseKey).not.toBe(edit.caseKey);
    vi.advanceTimersByTime(61000); returns(page([{ ...invoice, status: 'void' }]));
    expect((await submit({ ...edit, caseKey: changed.caseKey })).status).toBe(409);
    expect((await read()).rows).toEqual([]);
    await submit({ action: 'disconnect' });
    expect(await read()).toBeNull();
    expect((await submit(edit)).status).toBe(410);
  });

  it('discards a delayed payment check if the owner disconnects before the practice edit completes', async () => {
    vi.useFakeTimers();
    const submit = (body: object) => POST(request('late', body));
    setup(); returns(page([]));
    const pending = (await (await submit(input)).json()).view;
    await submit({ action: 'confirm', confirmation: pending.confirmation });
    vi.advanceTimersByTime(61000);
    returns(page([invoice]));
    const { view } = await (await submit({ action: 'sync' })).json();
    vi.advanceTimersByTime(61000);
    stub.mockImplementationOnce(async () => {
      await submit({ action: 'disconnect' });
      return Response.json(page([invoice]));
    });
    const response = await submit({ action: 'practice', journey: 'New parent', caseKey: view.rows[0].caseKey,
      revision: 1, command: { action: 'link' } });
    expect(response.status).toBe(410);
    expect((await response.json()).view).toBeNull();
    expect((await (await GET(request('late'))).json()).view).toBeNull();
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
    const { view } = await (await GET(request('first'))).json();
    expect(view.stage).toBe('confirm');
    const proceed = { action: 'confirm', confirmation: view.confirmation };
    expect((await POST(request('another', proceed))).status).toBe(410);
    expect(stub).toHaveBeenCalledTimes(2);
    expect((await POST(request('first', proceed))).status).toBe(200);
    expect((await POST(request('first', proceed))).status).toBe(409);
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
    setup();
    expect((await POST(request('expiry', input))).status).toBe(200);
    vi.advanceTimersByTime(3600001);
    expect(await (await GET(request('expiry'))).json()).toEqual({ view: null });
    stub.mockRejectedValueOnce(new Error('private-secret'));
    const response = await POST(request('error', input));
    expect(response.status).toBe(422);
    expect(await response.text()).not.toContain('private-secret');
  });
});
