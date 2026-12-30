'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { FiArrowLeft, FiChevronRight, FiFileText, FiPlus, FiRefreshCw } from 'react-icons/fi';
import { actionStyle, card, inputStyle, workspaceRequest } from '@/components/OperationalWorkspace';
import { registrationDesk, type StaffRegistration } from '@/lib/registration-types';
import { RegistrationSummary } from './RegistrationSummary';
import RegistrationForm from './RegistrationForm';

type Row = { id: string; name: string; state: string; createdAt: string; learners: number };
const date = (value: string) => new Date(value).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos',
}) + ' WAT';
const link = 'inline-flex items-center gap-2 min-h-10 text-sm font-bold text-blue-700 disabled:opacity-50';

function RegistrationDetails({ data, admin, refresh }: {
  data: StaffRegistration; admin: boolean; refresh: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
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

  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]">
    <RegistrationSummary data={data} />
    <aside className="min-w-0 space-y-4 text-sm">
      <section className={card + ' space-y-3'}>
        <h3 className="text-base font-bold">Parent access</h3>
        <p className="break-all">{data.email}<br/>{data.phone}</p>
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
          <p>Use an existing CMS purchase for this family. Check the learners, courses and batches first. Linking does not create a payment or place a learner.</p>
          <label className="block font-semibold">Purchase reference<input name="reference" required placeholder="PUR-…" className={inputStyle + ' mt-1'} /></label>
          <button disabled={busy} className={actionStyle}>Link purchase</button>
        </form>
      </details>}
      <section className={card}>
        <h3 className="mb-2 font-bold">Recent activity</h3>
        <ol className="divide-y">{data.history.map((h,i) => <li key={i} className="py-2">{h.action}
          <p className="text-xs text-slate-600">{date(h.createdAt)}</p></li>)}</ol>
      </section>
    </aside>
  </div>;
}

export default function Registrations({ admin, userId }: { admin: boolean; userId: string }) {
  const [view, setView] = useState('');
  const [offset, setOffset] = useState(0);
  const suffix = view === 'new' ? '?options=1' : view ? '?id=' + encodeURIComponent(view) : '?offset=' + offset;
  const { data, error, mutate, isValidating } = useSWR(['registration-desk', userId, suffix],
    () => workspaceRequest(registrationDesk + suffix), { revalidateOnFocus: view !== 'new', shouldRetryOnError: false, dedupingInterval: 0 });
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {view ? <button className={link} onClick={() => setView('')}><FiArrowLeft />All registrations</button> :
        <div><h2 className="text-xl font-bold">Registrations</h2>
          <p className="mt-1 text-sm text-slate-600">Record course choices before enrolment. Unpaid registrations reserve no places.</p></div>}
      <div className="flex items-center gap-4">
        {view !== 'new' && <button className={link} disabled={isValidating} onClick={() => mutate()}><FiRefreshCw />Refresh</button>}
        {!view && <button className={actionStyle + ' inline-flex items-center gap-2'} onClick={() => setView('new')}><FiPlus/>New registration</button>}
      </div>
    </div>
    {error ? <p className={card} role="alert">{error.message} <button className={link} onClick={() => mutate()}>Retry</button></p> :
      !data ? <p role="status" className={card}>Opening registrations…</p> :
      view === 'new' ? <RegistrationForm options={data} saved={id => { setOffset(0); setView(id); window.scrollTo(0,0); }} /> :
      view ? <RegistrationDetails data={data} admin={admin} refresh={mutate} /> :
        <section className="divide-y overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {!data.rows.length && <div className="space-y-2 p-10 text-center">
            <FiFileText className="mx-auto h-8 w-8 text-blue-700" />
            <h3 className="font-bold">No registrations yet</h3>
            <p className="text-sm text-slate-600">Start with a new or returning guardian’s email.</p></div>}
          {data.rows.map((r: Row) => <button key={r.id} onClick={() => setView(r.id)}
            className="flex w-full items-center gap-3 p-4 text-left text-sm hover:bg-blue-50 sm:px-6">
            <div className="min-w-0 flex-1"><p className="break-words font-bold">{r.name}</p>
              <p className="mt-1 text-xs text-slate-600">{r.learners} {r.learners === 1 ? 'learner' : 'learners'} · {date(r.createdAt)}</p></div>
            <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-semibold">{r.state}</span>
            <FiChevronRight className="shrink-0 text-blue-700" /></button>)}
          {(!!offset || data.more) && <div className="flex justify-between px-4">
            <button className={link} disabled={!offset} onClick={() => setOffset(offset - 20)}>Previous</button>
            <button className={link} disabled={!data.more} onClick={() => setOffset(offset + 20)}>Next</button></div>}
        </section>}
  </div>;
}
