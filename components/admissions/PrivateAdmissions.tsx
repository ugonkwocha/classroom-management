'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FiArrowLeft, FiArrowRight, FiCheckCircle, FiSearch } from 'react-icons/fi';
import { actionStyle, inputStyle } from '@/components/OperationalWorkspace';
import { practiceRecord, practiceStep, scenarios, type PracticeEdit, type PrivatePayment, type SuggestionSet } from '@/lib/zoho-admissions';
import type { Invoice } from '@/lib/admissions-review';
import InvoiceCase, { paymentAmount } from './InvoiceCase';
import CmsEnrolment, { type CmsAction } from './CmsEnrolment';

type Journey = Invoice['journey'];
const choices: Record<Journey, string> = {
  'New parent': 'Paid before registering',
  'Already registered': 'Find a submitted form',
  'Returning parent': 'Enrol two siblings',
  'Private plan': 'Assign a tutor and time',
};
const link = 'inline-flex min-h-10 items-center gap-2 font-semibold text-blue-700 hover:underline';
const muted = 'text-sm leading-relaxed text-slate-600';
const lastChange = (row: PrivatePayment) => row.enrolment?.savedAt ?? row.records[0]?.history[0]?.time ?? '';
const savedAt = (time: string) => new Date(time).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos',
}) + ' WAT';

function Payment({ row }: { row: PrivatePayment }) {
  return <div className="min-w-0 flex-1 space-y-1 break-words">
    <p className="text-base font-bold">{row.number || 'No invoice number'} · {paymentAmount(row)}</p>
    <p>{row.payer}{row.paymentDate && <span className="text-slate-600"> · {row.paymentDate}</span>}</p>
    <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800"><FiCheckCircle /> Paid in Zoho · Zero balance</p>
  </div>;
}

export default function PrivateAdmissions({ rows, busy, remembered, lookup, save, cms }: {
  rows: PrivatePayment[];
  busy: string;
  remembered: boolean;
  cms: CmsAction;
  lookup: (number: string) => Promise<{ foundKey?: string } | undefined>;
  save: (edit: PracticeEdit) => void;
}) {
  const [selection, setSelection] = useState<{ key: string; journey?: Journey; examples: boolean }>();
  const [missing, setMissing] = useState(false);
  const section = useRef<HTMLDivElement>(null);
  const row = rows.find(item => item.caseKey === selection?.key);
  const [suggestions, setSuggestions] = useState<Record<string, SuggestionSet>>({});
  const requested = useRef(new Set<string>());
  const [revision, setRevision] = useState(0);
  function refresh(key: string) {
    requested.current.delete(key);
    setSuggestions(old => { const next = { ...old }; delete next[key]; return next; });
    setRevision(v => v + 1);
  }
  useEffect(() => {
    if (busy) return;
    const candidates = row ? [row] : rows.slice(0, 25);
    const keys = candidates.filter(r => !r.enrolment && !requested.current.has(r.caseKey)).map(r => r.caseKey);
    if (!keys.length) return;
    keys.forEach(key => requested.current.add(key));
    void cms({ caseKey: keys[0], version: null, command: { kind: 'suggest', keys } }).then(data => {
      if (data?.suggestions) setSuggestions(old => ({ ...old, ...data.suggestions }));
    });
  }, [busy, cms, row, rows, revision]);
  const sample = scenarios.find(item => item.journey === selection?.journey);
  useEffect(() => {
    if (!selection) return;
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView({ block: 'start' });
  }, [selection]);
  function open(invoiceKey: string, choice?: Journey, examples = !!choice) {
    setSelection({ key: invoiceKey, journey: choice, examples });
    setMissing(false);
  }
  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMissing(false);
    const number = new FormData(event.currentTarget).get('number');
    if (typeof number !== 'string' || !number.trim()) return;
    const result = await lookup(number.trim());
    if (result?.foundKey) open(result.foundKey);
    else if (result) setMissing(true);
  }
  function queue() {
    const ordered = remembered ? [...rows].sort((a, b) => lastChange(b).localeCompare(lastChange(a))) : rows;
    return <>
      {selection?.key && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-amber-950">This payment changed or is no longer fully paid. Its previous practice is closed.</p>}
      <div>
        <h3 className="text-lg font-bold">Private paid invoices · {rows.length}</h3>
        <p className={muted}>{remembered && ordered.some(lastChange) && 'Your most recently saved work appears first. '}New payments appear here automatically while this tab is visible.</p>
      </div>
      {ordered.map(item => {
        const latest = item.records[0];
        const seats = item.enrolment?.seats;
        const suggested = suggestions[item.caseKey];
        const count = suggested && suggested.families.length + suggested.registrations.length;
        const scenario = scenarios.find(d => d.journey === latest?.journey);
        return <article key={item.caseKey} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
          <Payment row={item} />
          {!seats && suggested && <p className="text-sm font-semibold text-blue-800">
            {count ? count + (count === 1 ? ' possible match' : ' possible matches') : 'Find or create family'}
          </p>}
          {seats ? <div className="text-xs text-slate-600">
            <p className="font-semibold">{seats[0]?.enrollmentId ? 'Staging' : 'Previous simulation'} · {seats.filter(s => s.classId).length} of {seats.length} placed</p>
            {remembered && <p className="mt-1">Saved {savedAt(lastChange(item))}</p>}
          </div> : null}
          {scenario && <div className="text-xs text-slate-600">
            <button type="button" className={link} onClick={() => open(item.caseKey, latest.journey)}>Resume sample</button>
            <p className="font-semibold">{scenario.journey} · {practiceStep(scenario, latest)}</p>
            {remembered && lastChange(item) && <p className="mt-1">Saved {savedAt(lastChange(item))}</p>}
          </div>}
          <button className={actionStyle + ' flex items-center gap-2'} onClick={() => open(item.caseKey)}>
            {seats ? 'Resume Admissions' : 'Open Admissions'} <FiArrowRight />
          </button>
        </article>;
      })}
      <form onSubmit={find} autoComplete="off" className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <label htmlFor="private-invoice-number" className="block font-bold">Use an earlier paid invoice</label>
        <p className={muted}>Enter its exact invoice number to open just that payment from this business.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input id="private-invoice-number" name="number" type="text" required maxLength={100} autoComplete="off"
            placeholder="Invoice number" onChange={() => setMissing(false)} className={inputStyle + ' sm:max-w-xs'} />
          <button type="submit" className={actionStyle + ' flex items-center gap-2'}><FiSearch />
            {busy === 'lookup' ? 'Checking…' : 'Find invoice'}</button>
        </div>
        {missing && <p role="alert" className="font-semibold text-amber-900">No unique fully paid invoice matched. Check the number and balance in Zoho.</p>}
      </form>
    </>;
  }
  function detail(payment: PrivatePayment) {
    const current = sample && practiceRecord(payment, sample);
    const saved = current?.history[0]?.time;
    return <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button className={link} onClick={() => open('')}><FiArrowLeft /> All private invoices</button>
        {!selection.examples ? <button className={link} onClick={() => open(payment.caseKey, undefined, true)}>Sample exercises</button> :
          <button className={link} onClick={() => open(payment.caseKey)}>Use CMS family</button>}
        {sample && <button className={link} onClick={() => open(payment.caseKey, undefined, true)}>Change scenario</button>}
      </div>
      <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-4">
        <Payment row={payment} />
      </div>
      {!selection.examples ? <CmsEnrolment key={payment.caseKey} row={payment} suggestions={suggestions[payment.caseKey]} refresh={() => refresh(payment.caseKey)} cms={cms} busy={busy} remembered={remembered} /> : <>
      <div className="rounded-xl bg-blue-50 px-4 py-3 text-sm leading-relaxed text-blue-950">
        <p>Only the payment above is real. Families, placements, WhatsApp replies and emails are simulated.</p>
        <p role="status" className="mt-1 font-semibold">{!remembered ? 'Progress lasts for this private session.' :
          busy === 'practice' ? 'Saving privately…' : saved ? 'Saved privately · ' + savedAt(saved) :
            'Confirmed steps save automatically for your account in this browser.'}</p>
      </div>
      {!sample ? <>
        <h3 className="text-lg font-bold">Choose an Admissions scenario</h3>
        <div className="grid gap-3 sm:grid-cols-2">{scenarios.map(d => {
          const record = practiceRecord(payment, d);
          return <button key={d.journey} onClick={() => open(payment.caseKey, d.journey)}
            className="space-y-1 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-blue-500 hover:bg-blue-50">
            <span className="flex items-center justify-between gap-2 font-bold text-blue-800">{d.journey} <FiArrowRight /></span>
            <span className="block font-semibold">{choices[d.journey]}</span>
            <span className={'block ' + muted}>{d.programme} · {d.payer}</span>
            {record.revision > 0 && <span className="block text-xs font-semibold text-blue-700">Resume · {practiceStep(d, record)}</span>}
          </button>;
        })}</div>
      </> : <InvoiceCase key={payment.caseKey + '/' + sample.journey + '/' + current.revision} admin
        invoice={sample} payment={payment} record={current} save={command => save({ caseKey: payment.caseKey,
          journey: sample.journey, revision: current.revision, command })} />}
      </>}
    </>;
  }
  return <div ref={section} tabIndex={-1} className="scroll-mt-24 outline-none">
    <fieldset aria-label="Private Admissions" aria-busy={!!busy} disabled={!!busy} className="min-w-0 space-y-4 disabled:opacity-75">
      {row ? detail(row) : queue()}
    </fieldset>
  </div>;
}
