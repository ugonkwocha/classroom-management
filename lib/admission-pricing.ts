export type AdmissionPrice = { priceType: string; label: string; amount: number };
export type InvoiceAmount = { currency: string; total: number };
export const naira = (value: number) => '₦' + value.toLocaleString('en-NG', { maximumFractionDigits: 2 });
export const supportedInvoice = ({ currency, total }: InvoiceAmount) =>
  currency === 'NGN' && Number.isInteger(total) && total > 0 && total <= 2147483647;

// Try equal rates first. Mixed-rate suggestions are illustrative only. Bound
// the search so unusually large catalogues can still be reviewed manually.
function suggest(prices: AdmissionPrice[], total: number, count: number): AdmissionPrice[] {
  if (!count || !prices.length) return [];
  const standard = prices.find(p => p.priceType === 'FULL_PRICE') ?? prices[0];
  const equal = prices.find(p => p.amount * count === total);
  if (equal) return Array(count).fill(equal);
  const rates = [...new Map(prices.map(p => [p.amount, p])).values()];
  const min = Math.min(...rates.map(p => p.amount));
  const max = Math.max(...rates.map(p => p.amount));
  let partial = new Map<number, AdmissionPrice[]>([[0, []]]);
  let budget = 12000;
  for (let left = count - 1; left >= 0 && partial.size && budget > 0; left--) {
    const next = new Map<number, AdmissionPrice[]>();
    for (const [sum, picks] of partial) {
      for (const rate of rates) {
        if (--budget < 0) break;
        const value = sum + rate.amount;
        if (next.has(value) || total - value < left * min || total - value > left * max) continue;
        next.set(value, [...picks, rate]);
      }
    }
    partial = next;
  }
  const match = partial.get(total);
  return match?.length === count ? match : Array(count).fill(standard);
}

export function pricePlan(invoice: InvoiceAmount, prices: AdmissionPrice[], overrides: (string | undefined)[]) {
  const supported = supportedInvoice(invoice);
  const defaults = suggest(prices, supported ? invoice.total : 0, overrides.length);
  const picks = overrides.map((type, i) => type ? prices.find(p => p.priceType === type) : defaults[i]);
  const total = picks.reduce((sum, pick) => sum + (pick?.amount ?? 0), 0);
  const matches = supported && picks.every(Boolean) && total === invoice.total;
  return { picks, total, matches, supported };
}
