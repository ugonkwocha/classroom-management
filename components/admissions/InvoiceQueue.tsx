'use client';

import type { InvoiceAccess } from '@/lib/admissions-connection';

import Link from 'next/link';
import { PlacementAction } from './GroupPlacement';
import { useMemo, useState } from 'react';
import { FiArrowRight, FiCheckCircle, FiMail } from 'react-icons/fi';
import { actionStyle, inputStyle } from '@/components/OperationalWorkspace';
import { practiceStep, scenarios, type PrivatePayment, type SuggestionSet } from '@/lib/zoho-admissions';
import { batchSummary, emptyFilters, invoiceBatches, invoiceMatches, invoiceTab, invoiceTabs, type InvoiceTab } from '@/lib/zoho-queue';
import type { Invoice } from '@/lib/admissions-review';
import { paymentAmount } from './InvoiceCase';

const muted = 'text-sm leading-relaxed text-slate-600';
const lastChange = (row: PrivatePayment) => row.placement?.completedAt ?? row.enrolment?.savedAt ?? row.records[0]?.history[0]?.time ?? '';
export const savedAt = (time: string) => new Date(time).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos',
}) + ' WAT';

export function Payment({ row }: { row: PrivatePayment }) {
  return <div className="min-w-0 flex-1 space-y-1 break-words">
    <p className="text-base font-bold">{row.number || 'No invoice number'} · {paymentAmount(row)}</p>
    <p>{row.payer}{row.paymentDate && <span className="text-slate-600"> · {row.paymentDate}</span>}</p>
    <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800"><FiCheckCircle /> Paid in Zoho · Zero balance</p>
  </div>;
}

export function PlacementSummary({ row, support, refresh }: { refresh?: () => void; row: PrivatePayment; support?: boolean }) {
  const [message, setMessage] = useState('');
  const p = row.placement;
  const placed = p.learners.filter(l => l.group).length;
  return <div className="space-y-3">
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
      <h3 className="font-bold">{p.completedAt ? 'Completed · ' + savedAt(p.completedAt) : 'Payment confirmed'}</h3>
      {p.purchaseId && <p className="break-words">Purchase · {p.purchaseId}</p>}
      <p>Enrolled on staging · {placed} of {p.learners.length} placed</p>
      <p className="mt-2 break-words">{p.guardian} · {batchSummary(p)}</p>
    </div>
    {message && <p role="status">{message}</p>}
    {p.learners.map((l, i) => <article key={i} className="space-y-1 break-words rounded-xl border border-slate-200 p-4">
      <h4 className="text-base font-bold">{l.name}{l.programme && ' · ' + l.programme + ' · Batch ' + l.batch}</h4>
      {!l.group && <PlacementAction id={row.enrolment.seats[i].enrollmentId} familyId={row.enrolment.familyId}
        label="Place in class" onSave={value => { setMessage(value); refresh?.(); }} />}
      <p>{[l.course, l.group, l.schedule].filter(Boolean).join(' · ')}</p>
      <p className={l.emailIssue ? 'font-semibold text-amber-900' : 'text-emerald-800'}>{l.email}</p>
      {l.active && row.enrolment?.seats[i] && <PlacementAction id={row.enrolment.seats[i].enrollmentId}
        familyId={row.enrolment.familyId} label="Transfer or check email"
        onSave={value => { setMessage(value); refresh?.(); }} />}
    </article>)}
    {support ? <p className={muted}>Confirm parent agreement before a move. Refer exceptions to Admin.</p> :
    <p className={muted}>Manage class changes in <Link className="font-semibold text-blue-700 underline" href="/admissions?view=enrollments">Enrollments</Link>. Check <Link className="font-semibold text-blue-700 underline" href="/?tab=emails">Email Logs</Link> for delivery updates.</p>}
  </div>;
}

const tabKeys = Object.keys(invoiceTabs) as InvoiceTab[];
const guidance = {
  attention: 'Match new payments to a family or review a changed enrolment.',
  progress: 'Finish placing learners on the waitlist, including siblings on the same invoice.',
  completed: 'Invoices stay here for 30 days after the last learner is placed. Find older placements in All invoices.',
  all: 'Search the paid invoices in this connection, including placements older than 30 days.',
};
const empty = {
  attention: 'No payments need attention.',
  progress: 'No learners are waiting for placement.',
  completed: 'No invoices completed in the last 30 days.',
  all: 'No paid invoices in this connection yet.',
};
const pageSize = 20;
export const initialList = { tab: 'attention' as InvoiceTab, filters: emptyFilters, limit: pageSize };
type List = typeof initialList;

export default function InvoiceQueue({ access, rows, now, list, change, suggestions, open }: {
  access?: InvoiceAccess; rows: PrivatePayment[]; now: number; list: List; change: (next: List) => void;
  suggestions: Record<string, SuggestionSet>; open: (key: string, journey?: Invoice['journey']) => void;
}) {
  const { tab, filters, limit } = list;
  const update = (values: Partial<typeof filters>) => change({ tab, filters: { ...filters, ...values }, limit: pageSize });
  const sorted = useMemo(() => [...rows].sort((a, b) => lastChange(b).localeCompare(lastChange(a)) ||
    (b.paymentDate ?? '').localeCompare(a.paymentDate ?? '')), [rows]);
  const counts = { attention: 0, progress: 0, completed: 0, all: rows.length };
  const matches = sorted.filter(row => {
    const bucket = invoiceTab(row, now);
    if (bucket !== 'all') counts[bucket]++;
    return tab === 'all' ? invoiceMatches(row, filters) : tab === bucket;
  });
  const filtered = tab === 'all' && Object.values(filters).some(Boolean);
  const origins = rows.flatMap(r => invoiceBatches(r.placement));
  const programmes = [...new Set(origins.map(b => b.programme))].sort();
  const batches = [...new Set(origins.map(b => b.batch))].sort((a, b) => a - b);
  return <>
    <h3 className="text-lg font-bold">{access ? 'Invoice queue' : 'Private paid invoices'}</h3>
    <div role="group" aria-label="Invoice status" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 sm:grid-cols-4">
      {tabKeys.map(key => <button key={key} type="button" aria-pressed={tab === key}
        onClick={() => change({ ...initialList, tab: key })}
        className={'flex min-h-12 items-center justify-center gap-1.5 rounded-lg px-1 py-2 text-xs font-bold sm:text-sm ' +
          (tab === key ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-700 hover:bg-white')}>
        {invoiceTabs[key]} <span className={'rounded-full px-2 py-0.5 text-xs tabular-nums ' +
          (tab === key ? 'bg-blue-900 text-white' : 'bg-white text-slate-700')}>{counts[key]}</span>
      </button>)}
    </div>
    <p className={muted}>{guidance[tab]}</p>
    {tab === 'all' && <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <label className="block font-semibold">Search invoices
        <input autoComplete="off" type="search" className={inputStyle + ' mt-1 font-normal'} value={filters.search}
          onChange={e => update({ search: e.target.value })} placeholder="Invoice, purchase, payer, guardian or learner" />
      </label>
      <div className="grid grid-cols-2 gap-3 text-xs font-semibold lg:grid-cols-5">
        <label className="col-span-2 min-w-0">Programme
          <select className={inputStyle + ' mt-1 font-normal'} value={filters.programme} onChange={e => update({ programme: e.target.value })}>
            <option value="">All programmes</option>{programmes.map(p => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label className="col-span-2 min-w-0 lg:col-span-1">Batch
          <select className={inputStyle + ' mt-1 font-normal'} value={filters.batch} onChange={e => update({ batch: e.target.value })}>
            <option value="">All batches</option>{batches.map(b => <option key={b} value={b}>Batch {b}</option>)}
          </select>
        </label>
        <label className="min-w-0">Paid from<input type="date" className={inputStyle + ' mt-1 font-normal'}
          value={filters.from} onChange={e => update({ from: e.target.value })} /></label>
        <label className="min-w-0">Paid through<input type="date" className={inputStyle + ' mt-1 font-normal'}
          value={filters.to} onChange={e => update({ to: e.target.value })} /></label>
      </div>
      {filtered && <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status">{filters.to && filters.from > filters.to ? 'Check the payment date range.' :
          matches.length + ' of ' + rows.length + ' invoices'}</p>
        <button type="button" className="min-h-10 font-semibold text-blue-700 hover:underline" onClick={() => update(emptyFilters)}>Clear filters</button>
      </div>}
    </div>}
    {!matches.length && <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-600">
      {filtered ? 'No invoices match these filters.' : empty[tab]}</p>}
    {matches.slice(0, limit).map(row => {
      const latest = row.records[0];
      const p = row.placement;
      const suggested = suggestions[row.caseKey];
      const count = suggested && suggested.families.length + suggested.registrations.length;
      const scenario = scenarios.find(d => d.journey === latest?.journey);
      const placed = p?.learners.filter(l => l.group).length;
      return <article key={row.caseKey} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 lg:flex-row lg:items-center">
        <Payment row={row} />
        <div className="min-w-0 flex-1 space-y-1 break-words text-sm text-slate-600">
          {p ? <>
            <p className={'font-bold ' + (p.completedAt ? 'text-emerald-800' : 'text-blue-800')}>
              {p.completedAt ? 'Completed' : 'In progress'} · {placed} of {p.learners.length} placed</p>
            <p>{p.learners.map(l => l.name).join(', ')}</p>
            <p className="text-xs">{batchSummary(p)}</p>
            {p.completedAt && <p className="text-xs">Completed {savedAt(p.completedAt)}</p>}
            {p.learners.some(l => l.emailIssue) && <p className="flex items-center gap-1 font-semibold text-amber-900"><FiMail /> {access?.support ? 'Ask Admin to check email delivery' : 'Check Email Logs'}</p>}
          </> : <p className="font-semibold text-blue-800">{row.enrolment?.seats[0]?.enrollmentId ? 'Check enrolment in the CMS' :
            row.enrolment ? 'Previous simulation' : count ? count + (count === 1 ? ' possible match' : ' possible matches') : 'Find or create family'}</p>}
          {scenario && <p className="text-xs"><button type="button" className="min-h-10 font-semibold text-blue-700 hover:underline"
            onClick={() => open(row.caseKey, latest.journey)}>Resume sample</button> · {scenario.journey} · {practiceStep(scenario, latest)}</p>}
        </div>
        <button type="button" className={actionStyle + ' flex min-h-10 items-center justify-center gap-2'} onClick={() => open(row.caseKey)}>
          {p?.completedAt ? 'View details' : row.enrolment ? 'Resume Admissions' : 'Open Admissions'} <FiArrowRight />
        </button>
      </article>;
    })}
    {matches.length > limit && <button type="button" className="min-h-10 font-semibold text-blue-700 hover:underline"
      onClick={() => change({ ...list, limit: limit + pageSize })}>Show more invoices ({limit} of {matches.length})</button>}
  </>;
}
