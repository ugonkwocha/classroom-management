import type { PrivatePayment } from './zoho-admissions';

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
export function invoiceMatches(row: PrivatePayment, filters: typeof emptyFilters) {
  const p = row.placement;
  if (filters.programme && p?.programme !== filters.programme) return false;
  if (filters.batch && String(p?.batch) !== filters.batch) return false;
  if (filters.from && (!row.paymentDate || row.paymentDate < filters.from)) return false;
  if (filters.to && (!row.paymentDate || row.paymentDate > filters.to)) return false;
  const search = filters.search.trim().toLowerCase();
  if (!search) return true;
  const text = [row.number, row.payer, p?.purchaseId, p?.guardian, p?.programme, p && 'Batch ' + p.batch,
    ...(p?.learners.map(l => l.name) ?? [])].join(' ').toLowerCase();
  return search.split(/\s+/).every(word => text.includes(word));
}
