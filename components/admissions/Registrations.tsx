'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { FiArrowLeft, FiPlus, FiRefreshCw } from 'react-icons/fi';
import { actionStyle, card, inputStyle, workspaceRequest } from '@/components/OperationalWorkspace';
import { registrationDesk, type StaffRegistration } from '@/lib/registration-types';
import RegistrationOverview from './RegistrationOverview';
import { followUpLabel } from '@/lib/registration-guidance';
import FollowUpQueue, { initialFilters } from './RegistrationQueue';
import { RegistrationContact } from './RegistrationContact';
import { wat as date } from '@/lib/registration-follow-up-types';
import RegistrationForm from './RegistrationForm';
import type { InvoiceAccess } from '@/lib/admissions-connection';
import { InvoiceReview, RegistrationPlacements, useRegistrationInvoices } from './RegistrationInvoices';

const link = 'inline-flex items-center gap-2 min-h-10 text-sm font-bold text-blue-700 disabled:opacity-50';

function RegistrationDetails({ data, admin, refresh, access, userId }: {
  data: StaffRegistration; admin: boolean; refresh: () => Promise<unknown>; access?: InvoiceAccess; userId: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const invoices = useRegistrationInvoices(data, access, userId);
  const [receipt, setReceipt] = useState('');
  const tools = invoices.enabled && <InvoiceReview key={data.revision + access.accessKey} data={data}
    review={invoices} access={access} onSave={async reference => {
      setReceipt(reference);
      await refresh();
    }} />;
  async function apply(action: 'send' | 'revoke' | 'attach', reference?: string) {
    const prompt = action === 'send' ? 'Send a real verification email to ' + data.email + '? Use an inbox you control for staging.' :
      action === 'attach' ? 'Link the confirmed purchase to this registration? This ends any private email session.' :
        'Close access for this registration? Links and private sessions will stop working. Existing enrolments stay unchanged.';
    if (busy || !window.confirm(prompt)) return;
    setBusy(true);
    setMessage('');
    try {
      await workspaceRequest(registrationDesk, { id: data.id, revision: data.revision, confirmed: true, action, reference });
      await refresh();
      setMessage(action === 'send' ? 'Verification email sent.' : action === 'attach' ? 'Purchase linked.' : 'Registration access closed.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Please refresh and try again.'); }
    finally { setBusy(false); }
  }

  return <div className="max-w-6xl space-y-4">
    <RegistrationOverview data={data}/>
    {receipt && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-950">
      Enrolment saved · {receipt}</p>}
    <RegistrationPlacements data={data} refresh={refresh} />
    {data.reminders.length > 1 && tools && <section className={card}>{tools}</section>}
    {data.reminders.map(group => <RegistrationContact key={group.policy.programId} data={data} group={group} admin={admin} refresh={refresh}
      invoiceTools={data.reminders.length === 1 && tools} hasMatch={!!invoices.result?.invoices.length}/>)}
    {!data.isExample && <aside className="grid min-w-0 items-start gap-4 text-sm lg:grid-cols-2">
      <section className={card + ' space-y-3'}>
        <h3 className="text-base font-bold">Parent access</h3>
        <p className="break-all">{data.email}</p>
        {data.revoked ? <p className="font-bold text-slate-600">Access closed</p> : data.linked ?
          <p className="rounded-xl bg-blue-50 p-3 text-blue-950">{data.held ? 'Check the primary guardian’s portal access in Families before continuing.' :
            'Returning family · The primary guardian can open this registration from the family dashboard.'}</p> :
          <>
            {data.verifiedAt && <p className="font-semibold text-emerald-800">Email verified · {date(data.verifiedAt)}</p>}
            {data.lastSentAt && <p>Last sent · {date(data.lastSentAt)}</p>}
            <p className="rounded-xl bg-amber-50 p-3 text-amber-950">Staging sends real email. Use an inbox you control. A one-time link opens only this registration and expires in 30 minutes.</p>
            <button className={actionStyle} disabled={busy} onClick={() => apply('send')}>
              {data.lastSentAt ? 'Send new verification link' : 'Send verification link'}</button>
          </>}
        {message && <p role="status" className="rounded-xl bg-slate-100 p-3">{message}</p>}
        {!data.revoked && <button disabled={busy} onClick={() => apply('revoke')} className="block py-1 font-semibold text-red-700">Close registration access</button>}
      </section>
      {admin && !data.revoked && <details className={card}>
        <summary className="cursor-pointer font-bold">Link confirmed purchase</summary>
        <form className="mt-3 space-y-3" onSubmit={e => {
          e.preventDefault();
          apply('attach', String(new FormData(e.currentTarget).get('reference')));
        }}>
          <p>Use an existing CMS purchase for this family. Check the children, courses and batches first. Linking does not create a payment or place a child.</p>
          <label className="block font-semibold">Purchase reference<input name="reference" required placeholder="PUR-…" className={inputStyle + ' mt-1'} /></label>
          <button disabled={busy} className={actionStyle}>Link purchase</button>
        </form>
      </details>}
      <section className={card}>
        <h3 className="mb-2 font-bold">Recent activity</h3>
        <ol className="divide-y">{data.history.map((h,i) => <li key={i} className="py-2">{followUpLabel(h.action)}
          <p className="text-xs text-slate-600">{date(h.createdAt)}</p></li>)}</ol>
      </section>
    </aside>}
  </div>;
}

export default function Registrations({ admin, userId, access }: { admin: boolean; userId: string; access?: InvoiceAccess }) {
  const [view, setView] = useState('');
  const [filters, setFilters] = useState(initialFilters);
  const suffix = view === 'new' ? '?options=1' : view ? '?id=' + encodeURIComponent(view) : '';
  const { data, error, mutate, isValidating } = useSWR(view ? ['registration-desk', userId, suffix] : null,
    () => workspaceRequest(registrationDesk + suffix), { revalidateOnFocus: view !== 'new', refreshInterval: view === 'new' ? 0 : 60000, shouldRetryOnError: false, dedupingInterval: 0 });
  return <div className="space-y-4">
    <div className={'flex flex-wrap items-center justify-between gap-3' + (view ? ' max-w-6xl' : '')}>
      {view ? <button className={link} onClick={() => setView('')}><FiArrowLeft />All registrations</button> :
        <h2 className="text-xl font-bold">Registrations</h2>}
      <div className="flex items-center gap-4">
        {view && view !== 'new' && <button className={link} disabled={isValidating} onClick={() => mutate()}><FiRefreshCw />Refresh</button>}
        {!view && <button className={actionStyle + ' inline-flex items-center gap-2'} onClick={() => setView('new')}><FiPlus/>New registration</button>}
      </div>
    </div>
    {!view ? <FollowUpQueue admin={admin} userId={userId} filters={filters} change={setFilters}
      open={id => { setView(id); window.scrollTo(0,0); }}/> :
      error ? <p className={card} role="alert">{error.message} <button className={link} onClick={() => mutate()}>Retry</button></p> :
      !data ? <p role="status" className={card}>Opening registrations…</p> :
      view === 'new' ? <RegistrationForm options={data} saved={id => { setFilters(initialFilters); setView(id); window.scrollTo(0,0); }} /> :
      <RegistrationDetails key={view} data={data} admin={admin} refresh={mutate} access={access} userId={userId} />}
  </div>;
}
