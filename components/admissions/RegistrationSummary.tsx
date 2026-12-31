'use client';

import { useState } from 'react';
import { FiCheckCircle, FiClock, FiBookOpen } from 'react-icons/fi';
import { naira } from '@/lib/admission-pricing';
import { registrationTimeLabel, type RegistrationView, type SelectionView } from '@/lib/registration-types';

type Change = { action: 'report' | 'edit'; selectionId: string; offerId?: string };
const primary = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50';

export function RegistrationSummary({ data, onChange, busy, children }: {
  data: RegistrationView; children?: React.ReactNode; onChange?: (change: Change) => Promise<boolean>; busy?: boolean;
}) {
  const [edit, setEdit] = useState<{ item: SelectionView; mode: 'report' | 'edit' }>();
  const total = data.items.filter(i => i.status === 'Unpaid').reduce((sum, i) => sum + i.amount, 0);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#082951] p-5 text-white">
      <div><p className="text-xs font-bold uppercase tracking-widest text-blue-200">Registration</p>
        <h2 className="mt-1 break-words text-xl font-bold">{data.name}</h2>
        <p className="text-sm text-blue-100">{data.items.length} course {data.items.length === 1 ? 'selection' : 'selections'}</p></div>
      {total > 0 && <div><p className="text-sm text-blue-100">Estimated unpaid total</p>
        <strong className="text-2xl tabular-nums">{naira(total)}</strong></div>}
    </div>
    {total > 0 && <p className="text-sm leading-6 text-slate-600">Fees depend on the payment date. Unpaid selections do not reserve a place.</p>}
    {children}
    {data.items.map(item => {
      const unpaid = item.status === 'Unpaid';
      const review = item.status === 'Payment reported' || item.status === 'Check with Admissions';
      return <article key={item.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex min-w-0 items-center gap-2 break-words text-lg font-bold"><FiBookOpen className="shrink-0 text-blue-700" />{item.learner}</h3>
          <span className={'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ' +
            (unpaid ? 'bg-slate-100 text-slate-700' : review ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800')}>
            {unpaid || review ? <FiClock /> : <FiCheckCircle />}{item.status}
          </span>
        </div>
        <p className="text-sm text-slate-600">{item.programme} · Batch {item.batch}</p>
        <div className="flex flex-wrap items-start justify-between gap-2 border-t pt-3">
          <div><p className="font-bold">{item.course}</p><p className="text-sm text-slate-600">Preferred time · {registrationTimeLabel(item.time)}</p></div>
          {(unpaid || review) && <div className="text-sm"><b>{naira(item.amount)}</b> · {item.price}</div>}
        </div>
        {review && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          {item.status === 'Payment reported' ? (onChange ? 'The transfer is awaiting verification. Please don’t pay again.' :
            'The transfer is awaiting verification.') :
            'Please check this selection with Admissions before paying.'}</p>}
        {!review && !unpaid && <p className="text-sm text-slate-600">See the family dashboard for your enrolment. Please contact Support for changes.</p>}
        {onChange && unpaid && (edit?.item.id === item.id ?
          <form className="space-y-3 rounded-xl bg-slate-50 p-3 text-sm" onSubmit={async e => {
            e.preventDefault();
            const offerId = String(new FormData(e.currentTarget).get('offer') || '');
            if (await onChange({ action: edit.mode, selectionId: item.id, offerId })) setEdit(undefined);
          }}>
            {edit.mode === 'edit' ? <label className="block font-semibold">Approved options for {item.learner}
              <select name="offer" required defaultValue="" className="mt-2 block min-h-11 w-full rounded-lg border bg-white px-2">
                <option disabled value="">Select an option</option>
                {item.alternatives.map(o => <option key={o.id} value={o.id}>{o.courseName} · {registrationTimeLabel(o.time)}</option>)}
              </select></label> : <p>Have you transferred the fee for {item.learner} in Batch {item.batch}? Changes will pause while Admissions checks the payment.</p>}
            <div className="flex flex-wrap items-center gap-4"><button disabled={busy} className={primary}>
              {edit.mode === 'report' ? 'Yes, report transfer' : 'Save selection'}</button>
              <button type="button" disabled={busy} onClick={() => setEdit(undefined)} className="min-h-11 font-semibold">Cancel</button></div>
          </form> : <div className="flex flex-wrap items-center gap-3">
            <button className={primary} disabled={busy} onClick={() => setEdit({ item, mode: 'report' })}>I’ve made the transfer</button>
            {item.alternatives.length ? <button className="min-h-11 font-semibold text-blue-700" disabled={busy}
              onClick={() => setEdit({ item, mode: 'edit' })}>Change selection</button> :
              <span className="text-sm text-slate-600">Contact Support for other options.</span>}
          </div>)}
      </article>;
    })}
  </div>;
}
