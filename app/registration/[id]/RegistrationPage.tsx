'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { FiLock } from 'react-icons/fi';
import { registrationPath, type RegistrationView } from '@/lib/registration-types';
import { RegistrationSummary } from '@/components/admissions/RegistrationSummary';

async function request(id: string, data?: object) {
  const res = await fetch(registrationPath + (data ? '' : '?id=' + encodeURIComponent(id)), {
    cache: 'no-store', ...(data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...data }) }),
  });
  const result = await res.json();
  if (!res.ok) throw Object.assign(new Error(result.error || 'Please retry.'), { status: res.status });
  return result;
}

export default function RegistrationPage({ id }: { id: string }) {
  const [record, setRecord] = useState<RegistrationView>();
  const [token, setToken] = useState('');
  const openingLink = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    const code = window.location.hash.slice(1);
    if (code) {
      openingLink.current = true;
      // Keep the one-time credential out of request logs, referrers and browser history.
      window.history.replaceState(window.history.state, '', window.location.pathname);
      setToken(code);
    } else if (!openingLink.current) {
      request(id).then(value => { if (active) setRecord(value); }).catch(err => {
        if (active) setMessage(err.message || 'Could not load registration.');
      });
    }
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    if (!record || busy) return;
    let active = true;
    const check = () => {
      if (document.hidden) return;
      request(id).then(value => { if (active) setRecord(value); }).catch(() => {
        if (!active) return;
        setRecord(undefined);
        setMessage('Access could not be verified. Reopen your registration or contact Admissions.');
      });
    };
    const timer = setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [id, record, busy]);

  async function act(data: { action: string; token?: string }) {
    if (busy) return false;
    setBusy(true);
    setMessage('');
    try {
      const result = await request(id, { ...data, revision: record?.revision });
      if (data.action === 'verify') {
        setToken('');
        setRecord(await request(id));
      } else if (data.action === 'exit') {
        setRecord(undefined);
        setMessage('You have closed this registration session.');
      } else {
        setRecord(result);
        setMessage(data.action === 'edit' ? 'Your selection was updated.' : 'Transfer reported. Thank you.');
      }
      return true;
    } catch (error: any) {
      if (error.status === 403) { setToken(''); setRecord(undefined); }
      setMessage(error.message || 'Please try again.');
      return false;
    } finally { setBusy(false); }
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950">
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-bold text-blue-800">9jacodekids Academy</p>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600"><FiLock />Staging · Family access</span>
      </div>
      <h1 className="text-2xl font-black">Review registration</h1>
      {message && <p className="rounded-xl bg-blue-50 p-4 text-sm text-blue-950" role="status">{message}</p>}
      {token ? <section className="space-y-4 rounded-2xl border bg-white p-6">
        <h2 className="text-xl font-bold">Confirm your email</h2>
        <p>Continue to view the selections for this registration. The link works once and expires after 30 minutes.</p>
        <button className="rounded-xl bg-blue-700 px-5 py-3 font-bold text-white" disabled={busy}
          onClick={() => act({ action: 'verify', token })}>Verify and continue</button>
      </section> : record ? <>
        <RegistrationSummary key={record.revision} data={record} busy={busy} onChange={act} />
        <div className="flex flex-wrap justify-between gap-3 text-sm">
          {record.linked ? <Link className="font-bold text-blue-700" href="/parent">Back to family dashboard</Link> :
            <button className="min-h-11 font-bold text-blue-700" disabled={busy} onClick={() => act({ action: 'exit' })}>Close private session</button>}
          <button className="min-h-11 font-semibold" onClick={() => window.location.reload()}>Refresh</button>
        </div>
      </> : !message ? <p>Checking access…</p> :
        <div className="space-y-3 text-sm"><p>For a new link, contact Admissions. Returning parents can access their registrations from the family dashboard.</p>
          <Link className="font-bold text-blue-700" href="/parent">Open family dashboard</Link></div>}
    </div>
  </main>;
}
