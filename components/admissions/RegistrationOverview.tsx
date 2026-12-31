import { FiMail, FiPhone, FiUser } from 'react-icons/fi';
import { naira } from '@/lib/admission-pricing';
import { wat } from '@/lib/registration-follow-up-types';
import { registrationTimeLabel, type StaffRegistration, type SelectionView } from '@/lib/registration-types';

const columns = 'md:grid md:grid-cols-[1.1fr_1.15fr_1.2fr_0.85fr_1fr] md:items-center md:gap-4';
const statusLabel: Record<SelectionView['status'], string> = {
  Unpaid: 'Unpaid', 'Payment reported': 'Awaiting verification', 'Check with Admissions': 'Needs review',
  'Awaiting placement': 'Paid · Awaiting placement', Placed: 'Paid · Placed', Completed: 'Paid · Completed',
};

export default function RegistrationOverview({ data }: { data: StaffRegistration }) {
  const unpaid = data.items.filter(i => i.status === 'Unpaid');
  const total = unpaid.reduce((sum, i) => sum + i.amount, 0);
  return <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 bg-[#092952] px-4 py-4 text-white sm:px-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-blue-100"><FiUser aria-hidden/>Parent / Guardian</p>
          {data.isExample && <span className="rounded-md bg-white/10 px-2 py-0.5 text-xs">Example family</span>}
        </div>
        <h2 className="mt-1 break-words text-xl font-bold">{data.name}</h2>
        <p className="mt-1 text-xs text-blue-100">Registered {wat(data.createdAt)}</p>
      </div>
      <div className="min-w-0 space-y-1.5 text-sm">
        <p className="flex items-center gap-2"><FiPhone className="shrink-0 text-blue-200" aria-hidden/><span className="sr-only">Phone</span>{data.phone}</p>
        <p className="flex items-center gap-2"><FiMail className="shrink-0 text-blue-200" aria-hidden/><span className="sr-only">Email</span><span className="break-all">{data.email}</span></p>
      </div>
    </header>
    <section aria-label="Registered children" className="text-sm">
      <h3 className="px-4 py-3 text-base font-bold text-[#092952] sm:px-5">Registered children</h3>
      <div className={columns + ' hidden bg-slate-50 px-5 py-2 text-xs font-semibold text-slate-600'}>
        <span>Child</span><span>Course and preferred time</span><span>Programme and batch</span><span>Fee</span><span>Payment</span>
      </div>
      <ul className="divide-y divide-slate-100">
        {data.items.map(item => <li key={item.id} className={columns + ' grid grid-cols-[1fr_auto] gap-x-2 gap-y-2 break-words px-4 py-3 sm:px-5'}>
          <div className="min-w-0 font-bold text-[#092952]"><span className="block text-xs font-medium text-slate-600 md:sr-only">Child </span>{item.learner}</div>
          <div className="col-span-2 min-w-0 md:col-auto"><p className="font-semibold">{item.course}</p>
            {item.time && <p className="text-xs text-slate-600"><span className="md:sr-only">Preferred time · </span>{registrationTimeLabel(item.time)}</p>}</div>
          <p className="col-span-2 min-w-0 text-slate-700 md:col-auto">{item.programme} · Batch {item.batch}</p>
          <div className="col-span-2 min-w-0 md:col-auto"><span className="font-semibold">{naira(item.amount)}</span>
            <span className="ml-2 text-xs text-slate-600 md:ml-0 md:block">{item.price}</span></div>
          <div className="col-start-2 row-start-1 min-w-0 max-w-32 self-center md:col-auto md:row-auto md:max-w-none">
            <span className={'inline-block rounded-lg px-2 py-1 text-xs font-semibold ' +
              (item.status === 'Unpaid' ? 'bg-amber-50 text-amber-900' : ['Payment reported', 'Check with Admissions'].includes(item.status)
                ? 'bg-violet-50 text-violet-900' : 'bg-emerald-50 text-emerald-900')}>{statusLabel[item.status]}</span>
          </div>
        </li>)}
      </ul>
      {!!unpaid.length && <div className="flex flex-wrap-reverse items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-4 py-3 sm:px-5">
        <p className="max-w-md text-xs leading-5 text-slate-600">Fees depend on the payment date. Unpaid registrations do not reserve places.
          {data.items.some(i => i.status === 'Payment reported') && ' Payments awaiting verification are excluded.'}</p>
        <p className="flex flex-wrap items-center gap-x-3 font-semibold text-[#092952]">Estimated amount due <strong className="text-xl">{naira(total)}</strong></p>
      </div>}
    </section>
  </div>;
}
