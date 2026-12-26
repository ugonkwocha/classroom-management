// Only the server imports this module at runtime. No Zoho URLs come from user input.
import { createHash, randomUUID } from 'node:crypto';
import { zohoTrialOrganizationDigest } from './admissions-review-environment';
import type { PrivatePayment } from './zoho-admissions';

const api = 'https://www.zohoapis.com/invoice/v3';
const tokenURL = 'https://accounts.zoho.com/oauth/v2/token';
const pageSize = 200;
const maxPages = 10;

export class ZohoIssue extends Error {
  constructor(message: string, public expired = false) { super(message); }
}
export class ZohoAccessExpired extends ZohoIssue {}
type PaidRow = Omit<PrivatePayment, 'caseKey' | 'records' | 'enrolment'>;
type Business = {
  organization: string;
  ending: string;
  expiresAt: number;
  remembered?: boolean;
};
export type ConfirmationView = Business & { stage: 'confirm'; confirmation: string };
export type TrialView = Business & {
  stage: 'watching';
  started: number;
  checked: number;
  nextCheck: number;
  rows: PrivatePayment[];
};
type Connection = {
  token: string;
  organizationId: string;
};
export type Renewal = { clientId: string; clientSecret: string; refreshToken: string; organizationId: string };
// Never store the live invoice summary, access token or session-specific case key.
type SavedPractice = Pick<PrivatePayment, 'id' | 'records' | 'enrolment'> & { fingerprint: string };
export type SavedTrial = { renewal: Renewal; baseline: string[]; started: number; practice?: SavedPractice[] };
export type PendingTrial = Connection & { view: ConfirmationView; renewal?: Renewal };
// Contact hints are available to the matching service only. Never include them
// in the browser view, private checkpoints, shared payment or WordPress query.
export type InvoiceHint = { customer: string; email: string; phone: string };
export type Trial = Connection & {
  hints?: Map<string, InvoiceHint>;
  accessExpiresAt: number;
  baseline: Set<string>;
  view: TrialView;
};

function digits(value: unknown) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return /^[1-9]\d{0,29}$/.test(String(value)) ? String(value) : '';
}
function field(value: unknown, max = 250) {
  return typeof value === 'string' && value.trim().length <= max ? value.trim() : '';
}
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const academy = (value: string) => /(?:9ja|naija)codekids|codebottechnologies/.test(normalize(value));

// Numeric identifiers in API examples can exceed Number.MAX_SAFE_INTEGER.
// Node 22 provides the original decimal source to JSON.parse revivers.
function parseId(key: string, value: unknown, context?: { source?: string }) {
  return (key === 'invoice_id' || key === 'organization_id' || key === 'customer_id') && typeof value === 'number'
    ? context?.source ?? value : value;
}

// Only report known error categories. Zoho can include credentials in other
// response fields, so never return or log arbitrary provider messages.
function grantError(reason: unknown, status: number): ZohoIssue {
  switch (reason) {
    case 'invalid_code':
    case 'invalid_grant':
      return new ZohoIssue('Zoho rejected the one-time code. It may be expired, already used or copied incorrectly. Generate a new code in the same Self Client and submit it once before it expires.');
    case 'invalid_client':
      return new ZohoIssue('Zoho did not recognise the Client ID. Check that the console is on api-console.zoho.com and copy the Client ID from the same Self Client that generated the code.');
    case 'invalid_client_secret':
      return new ZohoIssue('Zoho rejected the client secret. Copy the Client ID and Client Secret together from the same Self Client’s Client Secret tab.');
    case 'invalid_scope':
    case 'scope_mismatch':
      return new ZohoIssue('Zoho rejected the permissions. Use Copy permissions below and paste both permissions into Scope before generating the code.');
    case 'invalid_redirect_uri':
      return new ZohoIssue('Zoho expected a redirect URL. Check that you selected Self Client in the API Console and generated the code there.');
    case 'access_denied':
      return new ZohoIssue('Zoho denied access. Check the selected account and any access restrictions before trying again.');
    case 'invalid_request':
    case 'unsupported_grant_type':
      return new ZohoIssue('Zoho rejected the connection request format. Pause retries and report this message.');
    default:
      return new ZohoIssue('Zoho did not issue a usable access token (HTTP ' + status + '). Pause retries and report this message.');
  }
}

async function request(url: string, options: RequestInit, renewing = false) {
  try {
    const response = await fetch(url, { ...options, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (response.status === 429) throw new ZohoIssue('Zoho has paused requests. Wait a few minutes before trying again.');
    if (response.status >= 500) throw new ZohoIssue('Zoho is unavailable. Try again later.');
    if (url === tokenURL) {
      const grant = await response.json().catch(() => null);
      if (!response.ok || grant?.error || !field(grant?.access_token, 2048)) {
        if (renewing) {
          const revoked = ['invalid_client', 'invalid_client_secret', 'invalid_grant', 'invalid_code',
            'invalid_token', 'invalid_refresh_token', 'access_denied'].includes(grant?.error);
          throw new ZohoIssue(revoked ? 'Zoho declined the saved connection. Reconnect with a fresh code.' :
            'Zoho could not renew access right now. Retry in a minute.', revoked);
        }
        throw grantError(grant?.error, response.status);
      }
      // Zoho documents both .com spellings. Never use the returned value as
      // a request destination. All subsequent reads use the fixed Invoice API.
      if (grant.api_domain != null && (typeof grant.api_domain !== 'string' ||
          !/^https:\/\/(?:www\.zohoapis|api\.zoho)\.com\/?$/i.test(grant.api_domain))) {
        throw new ZohoIssue('Zoho issued a token for an unexpected API domain. This trial supports the .com region only. No invoices were requested.', renewing);
      }
      return grant;
    }
    if (response.status === 401) throw new ZohoAccessExpired('Zoho access expired. Reconnect the business.', true);
    if (response.status === 403) {
      throw new ZohoIssue('Zoho declined access. Check the .com account and read permissions, then reconnect.', true);
    }
    const body = JSON.parse(await response.text(), parseId);
    if (!response.ok || body.code !== 0) {
      throw new ZohoIssue('Zoho could not complete this read. Check the organisation ID and both read permissions.');
    }
    return body;
  } catch (error) {
    if (error instanceof ZohoIssue) throw error;
    throw new ZohoIssue('The Zoho request could not be completed. Please try again.');
  }
}

function read(path: string, token: string, organizationId: string) {
  return request(api + path, { method: 'GET', headers: {
    Authorization: 'Zoho-oauthtoken ' + token,
    'X-com-zoho-invoice-organizationid': organizationId,
  } });
}

function amount(value: unknown) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
}

// Always scan the complete paid set. Sorting by invoice creation date alone misses
// a long-outstanding invoice that has just been paid. Never commit a partial scan.
async function scan(token: string, org: string, baseline?: Set<string>, requestedNumber?: string) {
  const ids = new Set<string>();
  const rows: PaidRow[] = [];
  const hints = new Map<string, InvoiceHint>();
  for (let page = 1; page <= maxPages; page++) {
    const data = await read('/invoices?filter_by=Status.Paid&per_page=' + pageSize + '&page=' + page, token, org);
    if (!Array.isArray(data.invoices)) throw new ZohoIssue('Zoho returned an incomplete invoice list. Retry the check.');
    for (const invoice of data.invoices) {
      if (!field(invoice?.status)) throw new ZohoIssue('Zoho did not return the invoice status. Retry the check.');
      if (invoice.status !== 'paid') continue;
      const id = digits(invoice.invoice_id);
      if (!id || (invoice.organization_id != null && digits(invoice.organization_id) !== org)) {
        throw new ZohoIssue('The invoice identity could not be verified. No results were updated.');
      }
      if (ids.has(id)) continue;
      ids.add(id);
      if (!baseline) continue;
      const number = field(invoice.invoice_number, 100);
      if (baseline.has(id) && (!requestedNumber || number !== requestedNumber)) continue;
      const total = amount(invoice.total);
      const currency = field(invoice.currency_code, 3);
      if (amount(invoice.balance) !== 0 || !Number.isFinite(total) || total <= 0 || !/^[A-Z]{3}$/.test(currency)) continue;
      hints.set(id, { customer: digits(invoice.customer_id),
        email: (field(invoice.customer_email) || field(invoice.email)).toLowerCase(),
        phone: field(invoice.customer_phone) || field(invoice.phone) });
      rows.push({ id, number,
        payer: field(invoice.customer_name) || 'No customer name', total, currency,
        paymentDate: /^\d{4}-\d{2}-\d{2}$/.test(invoice.last_payment_date) ? invoice.last_payment_date : null });
    }
    const more = data.page_context?.has_more_page;
    if (more != null && typeof more !== 'boolean') throw new ZohoIssue('Zoho returned an incomplete page. Retry the check.');
    if (more === false || (more == null && data.invoices.length < pageSize)) {
      return { ids, rows, hints, pages: page };
    }
  }
  throw new ZohoIssue('This account has too many paid invoices for the staging trial. No partial list was used.');
}

export async function verifyOrganization(input: Record<string, unknown>): Promise<PendingTrial> {
  const org = digits(field(input.organizationId, 30));
  const client = field(input.clientId, 256);
  const secret = field(input.clientSecret, 512);
  const code = field(input.code, 1024);
  if (!org) throw new ZohoIssue('Enter the numeric Organisation ID from Manage Organizations in Zoho Invoice.');
  // Reject other businesses before exchanging a code. Contact addresses can be shared.
  if (createHash('sha256').update(org).digest('hex') !== zohoTrialOrganizationDigest) {
    throw new ZohoIssue('This Organisation ID is not approved for the private test. Check the full ID in Manage Organizations. Nothing was sent to Zoho.');
  }
  if (!client || !secret || !code || input.confirmed !== true || academy(field(input.organizationName))) {
    throw new ZohoIssue('Enter and confirm the details of a different business. The academy account is excluded.');
  }
  const now = Date.now();
  if (new Set([client, secret, code]).size !== 3 || [client, secret, code].some(v => /[\s\u200B-\u200D\uFEFF]/.test(v))) {
    throw new ZohoIssue('The Client ID, client secret and one-time code must be different. Check for spaces or line breaks inside the copied values.');
  }
  if (/^ZohoInvoice\./i.test(code) || code.startsWith('{') || code.startsWith('[')) {
    throw new ZohoIssue('Paste only the one-time code displayed after you click Create in Zoho. The permission list belongs in Zoho’s Scope field.');
  }
  const grant = await request(tokenURL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: client, client_secret: secret, code,
    }).toString(),
  });
  const checked = await checkGrant(grant, org, now);
  let renewal: Renewal | undefined;
  if (input.remember === true) {
    const refreshToken = field(grant.refresh_token, 2048);
    if (!refreshToken) throw new ZohoIssue('Zoho did not supply a refresh token. Try a new code or choose a one-hour test. No connection was saved.');
    renewal = { clientId: client, clientSecret: secret, refreshToken, organizationId: org };
  }
  return { token: checked.token, organizationId: org, renewal, view: {
    stage: 'confirm', confirmation: randomUUID(), organization: checked.organization, ending: org.slice(-4),
    expiresAt: checked.expiresAt, remembered: !!renewal,
  } };
}

// Recheck the provider, granted scopes and exact business on every renewal.
async function checkGrant(grant: Record<string, unknown>, org: string, now: number, renewing = false) {
  const token = field(grant.access_token, 2048);
  if (grant.scope != null) {
    const scopes = new Set(field(grant.scope, 2048).split(/[,\s]+/).filter(Boolean));
    if (scopes.size !== 2 || !scopes.has('ZohoInvoice.settings.READ') || !scopes.has('ZohoInvoice.invoices.READ')) {
      throw new ZohoIssue('Generate a code with only the two listed read permissions.', renewing);
    }
  }
  const lifetime = Math.min(3600, Number(grant.expires_in ?? 3600));
  if (!Number.isFinite(lifetime) || lifetime <= 0) throw new ZohoIssue('Zoho did not provide a valid session duration.');
  const { organization } = await read('/organizations/' + org, token, org);
  const returnedId = digits(organization?.organization_id);
  const actual = field(organization?.name);
  const stop = (reason: string) => new ZohoIssue(reason + ' No invoices were requested.', renewing);
  if (!returnedId) throw stop('Zoho did not return a usable organisation ID. Pause retries and report this message.');
  if (returnedId !== org) throw stop('Zoho returned a different organisation ID. Check the business selected in Zoho Invoice and the API Console.');
  if (!actual) throw stop('Zoho did not return an organisation name. Pause retries and report this message.');
  if ([false, 'false', 0, '0'].includes(organization.is_org_active)) {
    throw stop('Zoho marked this organisation as inactive. Select an active business in Zoho Invoice.');
  }
  if (academy(actual)) throw stop('The business name returned by Zoho identifies the academy. Choose a different business.');
  if (academy(field(organization.website, 2048))) throw stop('The organisation’s website in Zoho matches the academy. This test excludes that profile.');
  return { token, organization: actual, expiresAt: now + lifetime * 1000 };
}

export async function renewTrial(saved: SavedTrial, loginExpiry: number, prior?: Trial): Promise<Trial> {
  const { clientId, clientSecret, refreshToken, organizationId: org } = saved.renewal;
  if (!org || digits(org) !== org || createHash('sha256').update(org).digest('hex') !== zohoTrialOrganizationDigest ||
      (prior && (prior.organizationId !== org || prior.view.started !== saved.started))) {
    throw new ZohoIssue('The saved business has changed. Reconnect the approved organisation.', true);
  }
  const now = Date.now();
  const grant = await request(tokenURL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret,
      refresh_token: refreshToken }).toString(),
  }, true);
  const checked = await checkGrant(grant, org, now, true);
  const rotated = field(grant.refresh_token, 2048);
  if (rotated) saved.renewal.refreshToken = rotated;
  return {
    token: checked.token, accessExpiresAt: checked.expiresAt, organizationId: org,
    hints: prior?.hints, baseline: prior?.baseline ?? new Set(saved.baseline),
    view: { stage: 'watching', organization: checked.organization, ending: org.slice(-4), remembered: true,
      expiresAt: loginExpiry, started: saved.started, checked: prior?.view.checked ?? 0,
      nextCheck: prior?.view.nextCheck ?? 0, rows: prior?.view.rows ?? [] },
  };
}

// Bind confirmation to this exact lookup. A stale tab cannot confirm a different
// business, and no invoice request is made during the organisation lookup.
export async function startTrial(pending: PendingTrial, confirmation: unknown): Promise<Trial> {
  const { token, organizationId: org, view } = pending;
  if (!confirmation || confirmation !== view.confirmation || view.expiresAt <= Date.now()) {
    throw new ZohoIssue('This confirmation has changed or expired. Reload and check the organisation again.');
  }
  const { ids, pages } = await scan(token, org);
  const started = Date.now();
  return { token, organizationId: org, accessExpiresAt: view.expiresAt, baseline: ids, view: {
    remembered: view.remembered,
    stage: 'watching', organization: view.organization, ending: view.ending, expiresAt: view.expiresAt, started,
    checked: started, nextCheck: started + interval(pages), rows: [],
  } };
}

// Limit the cost of following accounts with several pages of historical payments.
function interval(pages: number) { return Math.max(60000, pages * 15000); }

function fingerprint(row: PaidRow) {
  return createHash('sha256').update(JSON.stringify([
    row.id, row.number, row.payer, row.currency, row.total, row.paymentDate,
  ])).digest('hex');
}

export function savedPractice(rows: PrivatePayment[]): SavedPractice[] {
  return rows.filter(row => row.records.length || row.enrolment).map(row => ({
    id: row.id, fingerprint: fingerprint(row), records: row.records, enrolment: row.enrolment,
  }));
}

// Earlier payments stay hidden unless explicitly looked up or resuming saved work.
// Compare a fresh, complete paid list before restoring any records, even on restart.
export async function refreshTrial(trial: Trial, requestedNumber?: string, restoring: SavedPractice[] = []) {
  const saved = new Map(restoring.map(item => [item.id, item]));
  const excluded = new Set(trial.baseline);
  for (const id of saved.keys()) excluded.delete(id);
  const { rows: results, pages, hints } = await scan(trial.token, trial.organizationId, excluded, requestedNumber);
  const matches = requestedNumber ? results.filter(row => row.number === requestedNumber) : [];
  if (matches.length === 1) trial.baseline.delete(matches[0].id);
  const previous = new Map(trial.view.rows.map(row => [row.id, row]));
  const rows: PrivatePayment[] = [];
  for (const row of results) {
    const checkpoint = saved.get(row.id);
    const restore = checkpoint && checkpoint.fingerprint === fingerprint(row);
    if (restore) trial.baseline.delete(row.id);
    if (trial.baseline.has(row.id)) continue;
    const old = previous.get(row.id);
    rows.push(old && fingerprint(old) === fingerprint(row) ? old :
      { ...row, caseKey: randomUUID(), records: restore ? checkpoint.records : [],
        ...(restore && checkpoint.enrolment && { enrolment: checkpoint.enrolment }) });
  }
  trial.hints = new Map(rows.map(row => [row.id, hints.get(row.id)]));
  const checked = Date.now();
  return {
    view: { ...trial.view, rows, checked, nextCheck: checked + interval(pages) },
    pages,
    foundKey: matches.length === 1 ? rows.find(row => row.id === matches[0].id)?.caseKey : undefined,
  };
}

export async function syncTrial(trial: Trial) {
  return (await refreshTrial(trial)).view;
}
