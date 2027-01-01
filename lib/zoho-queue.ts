import type { InvoicePlacement, PrivatePayment } from './zoho-admissions';

export const invoiceTabs = {
  attention: 'Needs attention', progress: 'In progress', completed: 'Completed', all: 'All invoices',
} as const;
export type InvoiceTab = keyof typeof invoiceTabs;
export const completedWindow = 30 * 24 * 60 * 60 * 1000;

export function invoiceTab(row: PrivatePayment, now: number): InvoiceTab {
  const placement = row.placement;
  if (!placement) return 'attention';
  if (!placement.completedAt) return 'progress';
  return Date.parse(placement.completedAt) + completedWindow > now ? 'completed' : 'all';
}

export const emptyFilters = { search: '', programme: '', batch: '', from: '', to: '' };
export function invoiceBatches(p?: InvoicePlacement) {
  if (!p) return [];
  return p.learners.some(l => l.programme) ? p.learners.map(l => ({ programme: l.programme, batch: l.batch })) :
    [{ programme: p.programme, batch: p.batch }];
}

export function batchSummary(p: InvoicePlacement) {
  return [...new Set(invoiceBatches(p).map(b => b.programme + ' · Batch ' + b.batch))].join(' / ');
}

export function invoiceMatches(row: PrivatePayment, filters: typeof emptyFilters) {
  const p = row.placement;
  if ((filters.programme || filters.batch) && !invoiceBatches(p).some(b =>
    (!filters.programme || b.programme === filters.programme) && (!filters.batch || String(b.batch) === filters.batch))) return false;
  if (filters.from && (!row.paymentDate || row.paymentDate < filters.from)) return false;
  if (filters.to && (!row.paymentDate || row.paymentDate > filters.to)) return false;
  const search = filters.search.trim().toLowerCase();
  if (!search) return true;
  const text = [row.number, row.payer, p?.purchaseId, p?.guardian, p && batchSummary(p),
    ...(p?.learners.map(l => l.name) ?? [])].join(' ').toLowerCase();
  return search.split(/\s+/).every(word => text.includes(word));
}
