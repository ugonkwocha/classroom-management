// Only the server imports this module at runtime. No Zoho URLs come from user input.
const api = 'https://www.zohoapis.com/invoice/v3';
const tokenURL = 'https://accounts.zoho.com/oauth/v2/token';
const pageSize = 200;
const maxPages = 10;

export class ZohoIssue extends Error {
  constructor(message: string, public expired = false) { super(message); }
}
export type PaidRow = {
  id: string;
  number: string;
  payer: string;
  currency: string;
  total: number;
  paymentDate: string | null;
};
export type TrialView = {
  organization: string;
  ending: string;
  expiresAt: number;
  started: number;
  checked: number;
  nextCheck: number;
  rows: PaidRow[];
};
export type Trial = {
  token: string;
  organizationId: string;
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
  return (key === 'invoice_id' || key === 'organization_id') && typeof value === 'number'
    ? context?.source ?? value : value;
}

async function request(url: string, options: RequestInit) {
  try {
    const response = await fetch(url, { ...options, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (response.status === 429) throw new ZohoIssue('Zoho has paused requests. Wait a few minutes before trying again.');
    if (response.status === 401 || response.status === 403) {
      throw new ZohoIssue('Zoho declined access. Check the .com account and read permissions, then reconnect.', true);
    }
    if (response.status >= 500) throw new ZohoIssue('Zoho is unavailable. Try again later.');
    const body = JSON.parse(await response.text(), parseId);
    if (url === tokenURL) {
      if (!response.ok || body.error || !field(body.access_token, 2048) ||
          (body.api_domain && body.api_domain !== 'https://www.zohoapis.com')) {
        throw new ZohoIssue('Check the .com Self Client details and generate a fresh one-time code.');
      }
      return body;
    }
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
async function scan(token: string, org: string, baseline?: Set<string>) {
  const ids = new Set<string>();
  const rows: PaidRow[] = [];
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
      if (!baseline || baseline.has(id)) continue;
      const total = amount(invoice.total);
      const currency = field(invoice.currency_code, 3);
      if (amount(invoice.balance) !== 0 || !Number.isFinite(total) || total <= 0 || !/^[A-Z]{3}$/.test(currency)) continue;
      rows.push({ id, number: field(invoice.invoice_number, 100) || 'No invoice number',
        payer: field(invoice.customer_name) || 'No customer name', total, currency,
        paymentDate: /^\d{4}-\d{2}-\d{2}$/.test(invoice.last_payment_date) ? invoice.last_payment_date : null });
    }
    const more = data.page_context?.has_more_page;
    if (more != null && typeof more !== 'boolean') throw new ZohoIssue('Zoho returned an incomplete page. Retry the check.');
    if (more === false || (more == null && data.invoices.length < pageSize)) {
      return { ids, rows, pages: page };
    }
  }
  throw new ZohoIssue('This account has too many paid invoices for the staging trial. No partial list was used.');
}

export async function startTrial(input: Record<string, unknown>): Promise<Trial> {
  const org = digits(field(input.organizationId, 30));
  const name = field(input.organizationName);
  const client = field(input.clientId, 256);
  const secret = field(input.clientSecret, 512);
  const code = field(input.code, 1024);
  if (!org || !name || !client || !secret || !code || input.confirmed !== true || academy(name)) {
    throw new ZohoIssue('Enter and confirm the details of a different business. The academy account is excluded.');
  }
  const now = Date.now();
  const grant = await request(tokenURL, { method: 'POST', body: new URLSearchParams({
    grant_type: 'authorization_code', client_id: client, client_secret: secret, code,
  }) });
  const token = field(grant.access_token, 2048);
  if (grant.scope != null) {
    const scopes = new Set(field(grant.scope, 2048).split(/[,\s]+/).filter(Boolean));
    if (scopes.size !== 2 || !scopes.has('ZohoInvoice.settings.READ') || !scopes.has('ZohoInvoice.invoices.READ')) {
      throw new ZohoIssue('Generate a code with only the two listed read permissions.');
    }
  }
  const lifetime = Math.min(3600, Number(grant.expires_in ?? 3600));
  if (!Number.isFinite(lifetime) || lifetime <= 0) throw new ZohoIssue('Zoho did not provide a valid session duration.');
  const { organization } = await read('/organizations/' + org, token, org);
  const actual = field(organization?.name);
  if (digits(organization?.organization_id) !== org || organization.is_org_active === false ||
      actual.toLowerCase() !== name.toLowerCase() || [actual, field(organization.email), field(organization.website)].some(academy)) {
    throw new ZohoIssue('Organisation check failed. Check the exact business name and ID. No invoices were requested.');
  }
  const { ids, pages } = await scan(token, org);
  const started = Date.now();
  return { token, organizationId: org, baseline: ids, view: {
    organization: actual, ending: org.slice(-4), expiresAt: now + lifetime * 1000, started,
    checked: started, nextCheck: started + interval(pages), rows: [],
  } };
}

// Limit the cost of following accounts with several pages of historical payments.
function interval(pages: number) { return Math.max(60000, pages * 15000); }

export async function syncTrial(trial: Trial) {
  const { rows, pages } = await scan(trial.token, trial.organizationId, trial.baseline);
  const checked = Date.now();
  return { ...trial.view, rows, checked, nextCheck: checked + interval(pages) };
}
