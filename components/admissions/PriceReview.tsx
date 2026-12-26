import { FiCheckCircle, FiAlertCircle } from 'react-icons/fi';
import { inputStyle } from '@/components/OperationalWorkspace';
import { type AdmissionPrice, type InvoiceAmount, naira, pricePlan } from '@/lib/admission-pricing';

export default function PriceReview({ invoice, prices, plan, learners, change }: {
  invoice: InvoiceAmount; prices: AdmissionPrice[]; plan: ReturnType<typeof pricePlan>;
  learners: string[]; change: (index: number, priceType: string) => void;
}) {
  if (!learners.length) return null;
  if (!plan.supported || !prices.length) return <p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-950">
    {!plan.supported ? 'Review this invoice. Admissions can only match payments in whole Nigerian naira.' :
      'No active prices are available. Check Pricing before enrolling.'}</p>;
  const difference = invoice.total - plan.total;
  return <section aria-label="Payment breakdown" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">Payment breakdown</h3>
      <p className="text-sm font-semibold text-slate-700">Paid in Zoho · {naira(invoice.total)}</p>
    </div>
    <p className="text-sm text-slate-600">Check each suggested price against the agreed discount. You can change it for each learner.</p>
    {learners.map((name, i) => <label key={i} className="grid min-w-0 items-center gap-1 sm:grid-cols-2">
      <span className="break-words font-medium">{name || 'Learner ' + (i + 1)}</span>
      <select aria-label={'Price for ' + (name || 'Learner ' + (i + 1))} className={inputStyle}
        value={plan.picks[i]?.priceType || ''} onChange={e => change(i, e.target.value)}>
        {!plan.picks[i] && <option value="">Choose a price</option>}
        {prices.map(p => <option key={p.priceType} value={p.priceType}>{p.label} · {naira(p.amount)}</option>)}
      </select>
    </label>)}
    <div role="status" className={'flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 font-semibold ' +
      (plan.matches ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-950')}>
      <span>Total · {naira(plan.total)}</span>
      {plan.matches ? <span className="inline-flex items-center gap-2"><FiCheckCircle /> Matches payment</span> :
        <><span className="inline-flex items-center gap-2"><FiAlertCircle /> {naira(Math.abs(difference))} {difference > 0 ? 'below' : 'above'} payment</span>
          <p className="w-full text-sm font-normal">Review the learners and prices. Enrolment is blocked until the totals match.</p></>}
    </div>
  </section>;
}
