'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { FiLock, FiRefreshCw } from 'react-icons/fi';
import { actionStyle, inputStyle } from '@/components/OperationalWorkspace';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import type { ConfirmationView, TrialView } from '@/lib/zoho-invoice-trial';

const endpoint = '/api/portal/admissions/zoho';
const scopes = 'ZohoInvoice.settings.READ,ZohoInvoice.invoices.READ';
const time = (timestamp: number) => new Date(timestamp).toLocaleTimeString('en-GB');
const muted = 'text-sm leading-6 text-slate-600';
const panel = 'space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6';
const external = 'font-semibold text-blue-700 underline';

export default function ZohoTest() {
  const [view, setView] = useState<TrialView | ConfirmationView | null>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const [copied, setCopied] = useState('');
  const [now, setNow] = useState(Date.now);
  const pending = useRef(false);
  const panelRef = useRef<HTMLElement>(null);

  const run = useCallback(async (action: 'status' | 'connect' | 'confirm' | 'sync' | 'disconnect', fields = {}) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(action);
    setError('');
    try {
      const response = await fetchWithAuth(endpoint, { cache: 'no-store', ...(action !== 'status' && {
        method: 'POST', body: JSON.stringify({ ...fields, action }),
      }) });
      const result = await response.json();
      if (!response.ok) {
        if ([401, 403, 410].includes(response.status)) setView(null);
        setError(result.error || 'Unable to check Zoho right now.');
      } else {
        setView(result.view);
      }
    } catch {
      setError('Unable to reach staging. Reload the test to check the connection.');
    } finally {
      setRetry(action === 'connect');
      pending.current = false;
      setBusy('');
      setNow(Date.now());
      if (action === 'connect' || action === 'confirm' || action === 'disconnect') {
        setCopied('');
        requestAnimationFrame(() => panelRef.current?.scrollIntoView({ block: 'start' }));
      }
    }
  }, []);

  useEffect(() => { void run('status'); }, [run]);
  useEffect(() => {
    if (!view) return;
    const tick = () => {
      const stamp = Date.now();
      setNow(stamp);
      if (stamp >= view.expiresAt) {
        setView(null);
        setError('This private session has ended. Use a new code to start another test.');
      } else if (view.stage === 'watching' && stamp >= view.nextCheck && !document.hidden && !error) {
        void run('sync');
      }
    };
    const id = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [view, error, run]);

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const fields = { ...Object.fromEntries(data), confirmed: data.get('confirmed') === 'on' };
    for (const field of form.querySelectorAll<HTMLInputElement>('input[type=password]')) field.value = '';
    void run('connect', fields);
  }

  return <section ref={panelRef} className="min-w-0 scroll-mt-20 space-y-4 text-sm text-slate-900" aria-label="Private Zoho test">
    <div className="rounded-2xl bg-[#082850] p-5 text-white">
      <h2 className="flex items-center gap-2 text-lg font-bold"><FiLock /> Private Zoho test</h2>
      <p className="mt-1 leading-6 text-blue-100">Read-only · Only this signed-in session can see the results. Nothing enters the shared queue or changes in Zoho.</p>
    </div>
    {error && <div role="alert" className="space-y-2 rounded-xl bg-amber-50 p-4 text-amber-950">
      <p className="font-semibold">{error}</p>
      {retry && !view && <p>For privacy, the form cleared the client secret and one-time code. Paste the secret again first. If the code was sent or has expired, generate a new one last. Never share either value in chat.</p>}
    </div>}
    {view === undefined ? <p role="status">{error ? 'Refresh this page to retry.' : 'Checking your private session…'}</p> :
      !view ? <form className={panel} onSubmit={connect} method="post" autoComplete="off">
        <h3 className="text-lg font-bold">Connect another business for up to one hour</h3>
        <p className={muted}>Use your other business’s .com login. You’ll see the name Zoho returns for the ID you enter. No invoices are requested until you confirm the business.</p>
        <fieldset disabled={!!busy} className="min-w-0 space-y-4">
          <legend className="mb-2 font-semibold">1. Identify the organisation</legend>
          <p className={muted}>In Zoho Invoice, choose Manage Organizations and copy the full numeric ID for the approved business. A shared contact email is fine.</p>
          <div className="max-w-sm"><Field title="Organisation ID" name="organizationId" /></div>
          <h4 className="font-semibold">2. Set up a Self Client</h4>
          <p className={muted}>Open the <a className={external} href="https://api-console.zoho.com/" target="_blank" rel="noopener noreferrer">Zoho API Console</a> with that login. Choose Self Client and open Client Secret. Enter the two values here only. Never enter your Zoho password.</p>
          <div className="grid gap-4 md:grid-cols-2">
            <Field title="Client ID" name="clientId" />
            <Field title="Client secret" name="clientSecret" secret />
          </div>
          <h4 className="font-semibold">3. Generate the code last</h4>
          <p className={muted}>In Generate Code, paste these permissions into Scope. Enter “Private invoice test” as the description. If prompted, choose the same organisation. Click Create, then paste only the generated code below. Submit once before it expires.</p>
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 p-3 text-blue-900">
            <code className="min-w-0 select-all break-all">{scopes}</code>
            <button type="button" className={external} onClick={async () => {
              try { await navigator.clipboard.writeText(scopes); setCopied('Copied'); }
              catch { setCopied('Select and copy the permissions above.'); }
            }}>Copy permissions</button>
            <span role="status">{copied}</span>
          </div>
          <Field title="One-time code" name="code" secret />
          <p className={muted}>The server exchanges the code once. It keeps only the temporary access token, prior paid IDs and new invoice summaries in memory. It discards the client secret and refresh token. Disconnect to clear the session.</p>
          <label className="flex items-start gap-2"><input type="checkbox" name="confirmed" required className="mt-0.5 h-4 w-4 shrink-0" />
            I’m authorised to test this business’s invoices. I selected a separate business and excluded the academy account.</label>
          <button type="submit" className={actionStyle}>{busy === 'connect' ? 'Checking organisation…' : 'Check organisation'}</button>
        </fieldset>
      </form> : view.stage === 'confirm' ? <div className={panel}>
        <h3 className="text-lg font-bold">Is this the business you want to test?</h3>
        <div className="space-y-1 rounded-xl bg-slate-50 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Zoho Invoice organisation</p>
          <p className="break-words text-xl font-bold">{view.organization}</p>
          <p className={muted}>ID ending in {view.ending} · Matches the ID you entered</p>
        </div>
        <p className={muted}>Check this name against your other business in Zoho. Starting the test reads the paid invoice list and excludes earlier payments. Wait for “Watching for payments” before testing a new payment.</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className={actionStyle} disabled={!!busy} onClick={() => run('confirm', { confirmation: view.confirmation })}>
            {busy === 'confirm' ? 'Checking paid invoices…' : 'Confirm and start private test'}
          </button>
          <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 font-semibold" disabled={!!busy} onClick={() => run('disconnect')}>Cancel connection</button>
        </div>
      </div> : <div className={panel}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h3 className="break-words text-lg font-bold">{view.organization}</h3>
            <p className={muted}>Organisation ending {view.ending} · Session ends at {time(view.expiresAt)}</p></div>
          <button className="rounded-lg border border-slate-300 px-3 py-2 font-semibold" disabled={!!busy} onClick={() => run('disconnect')}>Disconnect</button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4">
          <div><p role="status" className="font-bold">{busy === 'sync' ? 'Checking Zoho…' : error ? 'Check paused · Last results shown' : 'Watching for payments'}</p>
            <p className={muted}>Started {time(view.started)} · Last checked {time(view.checked)}</p>
            {!error && <p className={muted}>Checks every {(view.nextCheck - view.checked) / 1000} seconds while visible.</p>}</div>
          <button className={actionStyle + ' inline-flex items-center gap-2'} disabled={!!busy || now < view.checked + 15000}
            onClick={() => run('sync')}><FiRefreshCw /> Check now</button>
        </div>
        <h3 className="text-base font-bold">New paid invoices · {view.rows.length}</h3>
        {!view.rows.length && <p className={muted}>No new fully paid invoices found. A full payment recorded on an older unpaid invoice also qualifies.</p>}
        {view.rows.map(row => <article key={row.id} className="flex flex-wrap justify-between gap-3 border-t pt-4">
          <div className="min-w-0 break-words"><strong>{row.number}</strong><p>{row.payer}</p>
            {row.paymentDate && <p className={muted}>Last payment · {row.paymentDate}</p>}</div>
          <div><strong>{row.currency} {row.total.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</strong>
            <p className="font-semibold text-emerald-800">Paid in Zoho · Zero balance</p></div>
        </article>)}
        <p className={muted}>This test follows Zoho’s invoice status. It cannot verify bank records or send messages. Disconnect clears the staging session and leaves your Zoho settings unchanged.</p>
      </div>}
  </section>;
}

function Field({ title, name, secret }: { title: string; name: string; secret?: boolean }) {
  return <label className="block min-w-0 font-medium">{title}
    <input required name={name} type={secret ? 'password' : 'text'} autoComplete={secret ? 'new-password' : 'off'}
      autoCapitalize="none" spellCheck={false} maxLength={1024} className={inputStyle + ' mt-1'} />
  </label>;
}
