'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { FiInbox, FiUsers } from 'react-icons/fi';
import { useAuth } from '@/lib/hooks/useAuth';

const ZohoTest = dynamic(() => import('./ZohoTest'), { ssr: false });
const PaidInvoices = dynamic(() => import('./PaidInvoices'), {
  loading: () => <p role="status">Opening the shared queue…</p>,
});

export default function AdmissionsTabs({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const view = useSearchParams().get('view');
  const paid = view === 'paid';
  const canTest = user?.role === 'SUPERADMIN';
  const zoho = canTest && view === 'zoho';
  const tab = (selected: boolean) => 'inline-flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold ' +
    (selected ? 'bg-blue-700 text-white' : 'text-slate-700 hover:bg-slate-100');
  return <>
    <nav aria-label="Admissions tools" className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
      <Link href="/admissions" className={tab(!paid && !zoho)} aria-current={!paid && !zoho ? 'page' : undefined}><FiUsers /> Families</Link>
      <Link href="/admissions?view=paid" className={tab(paid)} aria-current={paid ? 'page' : undefined}><FiInbox /> Paid invoices
        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-950">Trial</span>
      </Link>
      {canTest && <Link href="/admissions?view=zoho" className={tab(zoho)} aria-current={zoho ? 'page' : undefined}>
        Zoho test <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-800">My invoices</span>
      </Link>}
    </nav>
    {zoho ? <ZohoTest /> : paid ? <PaidInvoices /> : children}
  </>;
}
