'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { FiCheckCircle, FiFileText } from 'react-icons/fi';
import { actionStyle, card, inputStyle, workspaceRequest } from '@/components/OperationalWorkspace';
import { connectionEndpoint, type InvoiceAccess } from '@/lib/admissions-connection';
import { naira } from '@/lib/admission-pricing';
import { registrationTimeLabel, type RegistrationInvoice, type RegistrationMatches,
  type StaffRegistration, type SelectionView } from '@/lib/registration-types';
import { PlacementAction } from './GroupPlacement';

const link = 'min-h-11 font-semibold text-blue-700 hover:underline';
const eligible = (item: SelectionView) => item.status === 'Unpaid' || item.status === 'Payment reported';

export function useRegistrationInvoices(data: StaffRegistration, access: InvoiceAccess | undefined, userId: string) {
  const scope = JSON.stringify([userId, access?.accessKey, data.id, data.revision]);
  const [query, setQuery] = useState<{ scope: string; number: string }>();
  const number = query?.scope === scope ? query.number : '';
  const search = (value: string) => setQuery({ scope, number: value });
  const enabled = !!access && !data.revoked && !data.isExample && !data.restricted && data.items.some(eligible);
  const request = { registrationId: data.id, revision: data.revision, accessKey: access?.accessKey, number };
  const { data: matches, error, mutate } = useSWR<RegistrationMatches>(enabled ?
    ['registration-invoices', userId, access.canEnrol, request] : null,
  () => workspaceRequest(connectionEndpoint, { action: 'registrationMatches', ...request }),
  { refreshInterval: 15000, shouldRetryOnError: false, dedupingInterval: 0 });
  return { enabled, request, search, result: enabled && !error ? matches : undefined, error, mutate };
}

type Props = {
  data: StaffRegistration; review: ReturnType<typeof useRegistrationInvoices>;
  access: InvoiceAccess; onSave: (reference: string) => Promise<void>;
};

function Invoice({ invoice }: { invoice: RegistrationInvoice }) {
  return <div className="min-w-0 break-words">
    <p className="font-bold">{invoice.number || 'Paid invoice'} · {naira(invoice.total)}</p>
    <p>Payer · {invoice.payer}{invoice.paymentDate && ' · Paid ' + invoice.paymentDate}</p>
    <p className="text-xs font-semibold text-slate-600">{invoice.reason} · Paid in Zoho</p>
  </div>;
}

function Enrol({ data, access, review, invoice, cancel, onSave }: Props & {
  invoice: RegistrationInvoice; cancel: () => void;
}) {
  const [chosen, choose] = useState<Record<string, string>>({});
  const [confirmed, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const { canEnrol, prices } = review.result;
  const available = data.items.filter(eligible);
  const token = (p: typeof prices[number]) => JSON.stringify([p.priceType, p.amount]);
  const selections = available.filter(item => Object.hasOwn(chosen, item.id)).map(item => {
    const price = prices.find(p => token(p) === chosen[item.id]);
    return { id: item.id, priceType: price?.priceType, priceAmount: price?.amount };
  });
  const total = selections.reduce((sum, s) => sum + (s.priceAmount || 0), 0);
  const matches = total === invoice.total && selections.every(s => !!s.priceType);
  const authorised = canEnrol && access.canEnrol;
  function update(id: string, price?: string) {
    const next = { ...chosen };
    if (price === undefined) delete next[id];
    else next[id] = price;
    choose(next);
    confirm(false);
    setProblem('');
  }
  async function submit() {
    if (!matches || !confirmed || busy || !authorised) return;
    setBusy(true);
    try {
      const { reference } = await workspaceRequest(connectionEndpoint, { ...review.request,
        action: 'registrationEnrol', caseKey: invoice.caseKey, confirmed, selections });
      await onSave(reference);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Refresh and check the registration before retrying.');
      confirm(false);
      setBusy(false);
      await review.mutate();
    }
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-xl border border-blue-200 bg-blue-50/50 p-4 text-sm">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <Invoice invoice={invoice} />
      <button type="button" className={link} onClick={cancel}>Back to invoices</button>
    </div>
    <h4 className="font-bold">Which classes does this payment cover?</h4>
    {available.map(item => {
      const selected = Object.hasOwn(chosen, item.id);
      const quoted = prices.find(p => p.amount === item.amount && p.label === item.price);
      return <div key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3">
        <label className="flex min-w-0 flex-1 basis-56 items-start gap-2 break-words">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={selected}
            onChange={e => update(item.id, e.target.checked ? quoted ? token(quoted) : '' : undefined)} />
          <span className="min-w-0"><strong className="block">{item.learner} · {item.course}</strong>
            {item.programme} · Batch {item.batch}
            <span className="block text-xs text-slate-600">{registrationTimeLabel(item.time)} · {naira(item.amount)} · {item.status}</span>
          </span>
        </label>
        {selected && <label className="w-full min-w-0 text-xs font-semibold sm:max-w-60">Price paid
          <select className={inputStyle + ' mt-1 font-normal'} value={prices.some(p => token(p) === chosen[item.id]) ? chosen[item.id] : ''}
            onChange={e => update(item.id, e.target.value)}>
            <option value="">Choose a price</option>
            {prices.map(p => <option key={p.priceType} value={token(p)}>{p.label} · {naira(p.amount)}</option>)}
          </select></label>}
      </div>;
    })}
    <div role="status" className={'rounded-xl p-3 font-semibold ' + (matches ? 'bg-emerald-100 text-emerald-950' : 'bg-white')}>
      Selected classes · {naira(total)} / {naira(invoice.total)}
      {matches ? <span className="flex items-center gap-1"><FiCheckCircle /> Total matches the invoice</span> :
        !!selections.length && <p className="text-amber-900">Check the classes and prices. The total must match the paid invoice.</p>}
    </div>
    {authorised ? <>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={confirmed} disabled={!matches}
          onChange={e => confirm(e.target.checked)} />
        <span>I checked the parent’s proof of payment and confirmed this invoice covers the selected classes for {data.name}.</span>
      </label>
      <p className="text-xs text-slate-700">{!data.linked && 'This creates the family. '}Only selected classes will be enrolled. Class emails go out at placement.</p>
      <button type="button" className={actionStyle + ' min-h-11'} disabled={!confirmed || !matches}
        onClick={submit}>{busy ? 'Enrolling…' : 'Confirm and enrol'}</button>
    </> : <p className="font-semibold">Ask Admin or a designated Customer Support officer to confirm this enrolment.</p>}
    {problem && <p role="alert" className="font-semibold text-red-800">{problem}</p>}
  </fieldset>;
}

export function InvoiceReview(props: Props) {
  const { review, data, access } = props;
  const [key, select] = useState('');
  const [searching, showSearch] = useState(false);
  const { result, request, error } = review;
  if (error) return <p role="alert" className="text-sm text-amber-900">{error.message} <button className={link}
    onClick={() => review.mutate()}>Check again</button></p>;
  if (!result) return <p role="status" className="text-sm">Checking paid invoices…</p>;
  const invoice = result.invoices.find(i => i.caseKey === key);
  if (invoice) return <Enrol key={JSON.stringify(invoice)} {...props} invoice={invoice} cancel={() => select('')} />;
  return <div className="space-y-2 text-sm">
    {key && <p role="alert" className="text-amber-900">That invoice is no longer available. Refresh the registration before continuing.</p>}
    {!!result.invoices.length ? <section className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3">
      <h4 className="flex items-center gap-2 font-bold text-blue-950"><FiFileText />
        {result.invoices.length === 1 ? 'Possible paid invoice found' : 'Several possible invoices found'}</h4>
      <p>Check the invoice against the parent’s proof of payment before enrolling.</p>
      {result.invoices.map(i => <div key={i.caseKey} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3">
        <Invoice invoice={i} />
        <button className={actionStyle + ' min-h-11'} onClick={() => select(i.caseKey)}>
          {result.canEnrol && access.canEnrol ? 'Review invoice and enrol' : 'Review invoice'}</button>
      </div>)}
    </section> : request.number ? <p role="status">No unused paid invoice found with that number in Paid invoices.</p> :
      data.items.some(i => i.status === 'Payment reported') && !result.notice &&
      <p className="text-slate-700">No matching paid invoice yet. New matches will appear here.</p>}
    {result.notice && <p className="text-amber-900">{result.notice}</p>}
    {searching ? <form className="flex flex-wrap items-end gap-2" onSubmit={e => {
      e.preventDefault();
      const value = String(new FormData(e.currentTarget).get('number')).trim();
      select('');
      if (value === request.number) void review.mutate();
      else review.search(value);
    }}>
      <label className="w-full max-w-xs font-semibold">Exact Zoho invoice number
        <input className={inputStyle + ' mt-1 font-normal'} name="number" maxLength={100} required defaultValue={request.number} autoComplete="off" /></label>
      <button className={actionStyle + ' min-h-11'}>Find invoice</button>
      <button type="button" className={link} onClick={() => { select(''); review.search(''); showSearch(false); }}>Cancel search</button>
    </form> : <button className={link} onClick={() => showSearch(true)}>Find a paid invoice by number</button>}
  </div>;
}

export function RegistrationPlacements({ data, refresh }: { data: StaffRegistration; refresh: () => Promise<unknown> }) {
  const [message, setMessage] = useState('');
  if (data.restricted || data.revoked || data.isExample) return null;
  const waiting = data.placements.filter(seat => data.items.some(i => i.id === seat.selectionId && i.status === 'Awaiting placement'));
  if (!waiting.length && !message) return null;
  return <section className={card + ' space-y-3 text-sm'}>
    <h3 className="text-base font-bold">Class placement</h3>
    {message && <p role="status">{message}</p>}
    {waiting.map(seat => {
      const item = data.items.find(i => i.id === seat.selectionId);
      return <div key={seat.selectionId} className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 break-words"><strong>{item.learner} · {item.course}</strong>
          <p>{item.programme} · Batch {item.batch} · {registrationTimeLabel(item.time)}</p></div>
        <PlacementAction id={seat.enrollmentId} familyId={seat.familyId} label="Place in class"
          onSave={text => { setMessage(text); void refresh(); }} />
      </div>;
    })}
    {!!waiting.length && <p className="text-slate-600">Confirming placement sends real class emails. Check the recipients first.</p>}
  </section>;
}
