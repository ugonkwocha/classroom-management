'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { FiCheckCircle, FiRefreshCw } from 'react-icons/fi';
import { workspaceRequest } from '@/components/OperationalWorkspace';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import { closed, invoices, nextStep, placed, type Command, type RecordView, type ReviewData } from '@/lib/admissions-review';
import InvoiceCase, { money } from './InvoiceCase';

const endpoint = '/api/portal/admissions/review';

export default function PaidInvoices() {
  const { data, error, mutate, isValidating } = useSWR<ReviewData>(endpoint, (url: string) => workspaceRequest(url),
    { refreshInterval: 15000, revalidateOnFocus: true, shouldRetryOnError: false });
  const [index, setIndex] = useState(0);
  const [report, setReport] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedRevision, setSavedRevision] = useState<number>();
  const [failure, setFailure] = useState('');
  const open = (i: number) => { setIndex(i); setReport(false); setSavedRevision(undefined); setFailure(''); };

  async function submit(record: RecordView, command: Command) {
    if (busy) return;
    setBusy(true);
    setSavedRevision(undefined);
    setFailure('');
    try {
      const response = await fetchWithAuth(endpoint, { method: 'POST',
        body: JSON.stringify({ id: record.id, revision: record.revision, command }) });
      const result = await response.json();
      if (!response.ok) {
        await mutate();
        setFailure(result.error || 'Could not update this case.');
        return;
      }
      await mutate(result, { revalidate: false });
      setSavedRevision(record.revision + 1);
    } catch {
      setFailure('Could not confirm the update. Refresh the queue before retrying.');
      await mutate().catch(() => undefined);
    } finally { setBusy(false); }
  }
  const refresh = <button type="button" className="flex items-center gap-1.5 rounded-lg px-2 py-2 font-semibold text-blue-700 hover:bg-blue-50"
    disabled={isValidating || busy} onClick={() => { setSavedRevision(undefined); setFailure(''); void mutate().catch(() => undefined); }}>
    <FiRefreshCw className={isValidating ? 'animate-spin' : ''} /> Refresh</button>;
  if (error) return <section className="rounded-xl bg-white p-5" role="alert">Unable to load the trial queue. {refresh}</section>;
  if (!data) return <p role="status">Loading paid invoices…</p>;
  const current = data.cases[index];
  const count = data.cases.filter((c, i) => !closed(invoices[i], c.state)).length;
  const showResults = data.admin && report;
  const tab = (selected: boolean) => 'border-b-2 px-1 py-3 font-semibold ' +
    (selected ? 'border-blue-700 text-blue-700' : 'border-transparent text-slate-600');
  return <section aria-label="Paid invoices trial" className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white text-sm text-slate-900 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3 bg-[#082850] px-5 py-4 text-white">
      <div><h2 className="flex items-center gap-2 text-lg font-bold"><FiCheckCircle className="text-emerald-300" /> Zoho Invoice · Staging trial</h2>
        <p className="mt-1 text-xs leading-5 text-blue-100">Sample paid invoices only. Changes are shared with staging staff. No live sync, messages or emails.</p></div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-x-3 border-b px-4">
      <div className="flex flex-wrap gap-x-4">
        <button disabled={busy} className={tab(!showResults)} aria-pressed={!showResults} onClick={() => setReport(false)}>Shared queue · {count} open</button>
        {data.admin && <button disabled={busy} className={tab(showResults)} aria-pressed={showResults} onClick={() => setReport(true)}>Registration results</button>}
      </div>{refresh}
    </div>
    {showResults ? <Results records={data.cases} open={open} /> : <div className="grid lg:grid-cols-[minmax(225px,31%)_minmax(0,1fr)]">
      <div className="grid grid-cols-2 content-start gap-2 border-b bg-slate-50 p-2 sm:p-3 lg:grid-cols-1 lg:border-b-0 lg:border-r">
        {invoices.map((d, i) => {
          const r = data.cases[i].state;
          const tone = r.hold ? 'bg-amber-100 text-amber-900' : closed(d, r) ? 'bg-emerald-100 text-emerald-900' : 'bg-blue-50 text-blue-800';
          return <button key={d.id} disabled={busy} onClick={() => open(i)} aria-pressed={index === i}
            className={'min-w-0 rounded-xl border p-2.5 text-left sm:p-3 ' + (index === i
              ? 'border-blue-600 bg-white shadow-[inset_3px_0_0_#2563eb]' : 'border-slate-200 bg-white hover:border-blue-400')}>
            <span className="block font-bold">{d.payer}</span>
            <span className="block text-xs text-slate-600">{d.journey}</span>
            <span className="mt-1 hidden text-xs text-slate-600 sm:block">{d.id} · {money(d.unit * d.quantity)}</span>
            <span className={'mt-2 inline-block rounded-md px-2 py-1 text-xs font-semibold ' + tone}>{nextStep(d, r)}</span>
          </button>;
        })}
      </div>
      <div className="min-w-0 p-4 sm:p-5">
        {failure && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-red-900">{failure}</p>}
        {savedRevision === current.revision && <p role="status" className="mb-3 rounded-lg bg-emerald-50 p-3 text-emerald-900">{current.history[0]?.event}</p>}
        <fieldset disabled={busy} className="min-w-0 disabled:opacity-70" aria-busy={busy}>
          {/* A colleague sharing just the PDF should not clear draft course choices. */}
          <InvoiceCase key={current.id + '/' + current.formRevision} invoice={invoices[index]} record={current}
            admin={data.admin} save={command => submit(current, command)} />
        </fieldset>
      </div>
    </div>}
  </section>;
}

function Results({ records, open }: { records: RecordView[]; open: (i: number) => void }) {
  const registered = (i: number) => !!records[i].state.seats.length || invoices[i].journey === 'Already registered';
  const stats = [
    ['Paid invoices', invoices.length],
    ['Registrations', records.filter((_, i) => registered(i)).length],
    ['Eligible Leads', records.filter((_, i) => registered(i) && invoices[i].journey !== 'Returning parent').length],
    ['Group placements', records.reduce((sum, r) => sum + placed(r.state), 0)],
  ];
  return <div className="space-y-4 p-4 sm:p-6">
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {stats.map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-3"><p className="text-slate-600">{label}</p><strong className="text-2xl">{value}</strong></div>)}
    </div>
    <p className="text-xs text-slate-600">This exercise assumes tracking consent. Each parent submission counts once. Staff entries and payments add no Leads. Nothing goes to Meta.</p>
    {records.map(({ id, state }, i) => {
      const d = invoices[i];
      return <button key={id} onClick={() => open(i)} className="grid w-full gap-1 border-t py-3 text-left sm:grid-cols-3">
        <span className="font-semibold text-blue-700">{d.payer} · {id}</span>
        <span>{registered(i) ? d.journey === 'Returning parent' ? 'Staff entry' : 'Parent form' : 'No form yet'} · {money(d.unit * d.quantity)}</span>
        <span>{nextStep(d, state)}</span>
      </button>;
    })}
  </div>;
}
