'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { FiLock, FiRefreshCw } from 'react-icons/fi';
import { actionStyle, inputStyle } from '@/components/OperationalWorkspace';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import type { ConfirmationView, TrialView } from '@/lib/zoho-invoice-trial';
import type { CmsRequest, CmsResult } from '@/lib/zoho-admissions';
import { connectionEndpoint } from '@/lib/admissions-connection';
import PrivateAdmissions from './PrivateAdmissions';

const endpoint = '/api/portal/admissions/zoho';
const scopes = 'ZohoInvoice.settings.READ,ZohoInvoice.invoices.READ';
const time = (timestamp: number) => new Date(timestamp).toLocaleTimeString('en-GB');
const muted = 'text-sm leading-6 text-slate-600';
const panel = 'space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6';
const external = 'font-semibold text-blue-700 underline';

export default function ZohoTest({ refreshAccess }: { refreshAccess: () => Promise<unknown> }) {
  const [view, setView] = useState<TrialView | ConfirmationView | null>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const [resumable, setResumable] = useState(false);
  const [copied, setCopied] = useState('');
  const [now, setNow] = useState(Date.now);
  const pending = useRef(false);
  const panelRef = useRef<HTMLElement>(null);

  const run = useCallback(async (action: 'status' | 'connect' | 'confirm' | 'sync' | 'disconnect' | 'lookup' | 'practice' | 'cms', fields = {}) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(action);
    setError('');
    let restoring = false;
    try {
      let response = await fetchWithAuth(endpoint, { cache: 'no-store', ...(action !== 'status' && {
        method: 'POST', body: JSON.stringify({ ...fields, action }),
      }) });
      let result = await response.json();
      if (result.resumable && action !== 'disconnect') {
        restoring = true;
        setBusy('resume');
        setView(null);
        setResumable(true);
        response = await fetchWithAuth(endpoint, { cache: 'no-store', method: 'POST', body: JSON.stringify({ action: 'resume' }) });
        result = await response.json();
      }
      setResumable(restoring && !response.ok && ![401, 403, 410].includes(response.status));
      if (!response.ok) {
        if ([401, 403, 404, 410].includes(response.status)) setView(null);
        else if (response.status === 409 && result.view) {
          setView(result.view);
          if (action === 'cms') return { directory: { error: result.error } as CmsResult };
        }
        setError(result.error || 'Unable to check Zoho right now.');
      } else {
        setView(result.view);
        if (restoring && (action === 'lookup' || action === 'practice' || action === 'cms')) {
          setError('Your connection resumed. Open the invoice again to repeat the last step.');
          return;
        }
        return { foundKey: result.foundKey as string | undefined, directory: result.directory as CmsResult | undefined };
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
  const cms = useCallback(async (input: CmsRequest) => (await run('cms', input))?.directory, [run]);

  useEffect(() => {
    void run('status');
    const recheck = () => { if (!document.hidden) void run('status'); };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('pageshow', recheck);
    return () => {
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('pageshow', recheck);
    };
  }, [run]);
  useEffect(() => {
    if (error) panelRef.current?.scrollIntoView({ block: 'start' });
  }, [error]);
  useEffect(() => {
    if (!view) return;
    const tick = () => {
      const stamp = Date.now();
      setNow(stamp);
      if (stamp >= view.expiresAt) {
        setView(null);
        setError(view.remembered && view.stage === 'watching' ? 'Sign in to staging again in this browser to resume Zoho.' :
          'This private session has ended. Use a new code to start another test.');
      } else if (view.stage === 'watching' && stamp >= view.nextCheck && !document.hidden && !error) {
        void run('sync');
      }
    };
    const id = window.setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [view, error, run]);

  async function activate(shared: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy('activate');
    setError('');
    try {
      const response = await fetchWithAuth(connectionEndpoint, { method: 'POST', body: JSON.stringify({
        action: 'activate', confirmed: true, shared,
      }) });
      if (!response.ok) throw new Error();
      await refreshAccess();
    } catch {
      setError('Could not confirm the change. Reload Admissions to check the connection before trying again.');
    } finally {
      pending.current = false;
      setBusy('');
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const fields = { ...Object.fromEntries(data), confirmed: data.get('confirmed') === 'on', remember: data.has('remember') };
    for (const field of form.querySelectorAll<HTMLInputElement>('input[type=password]')) field.value = '';
    void run('connect', fields);
  }

  return <section ref={panelRef} className="min-w-0 scroll-mt-20 space-y-4 text-sm text-slate-900" aria-label="Zoho test · My invoices">
    <div className="rounded-2xl bg-[#082850] p-5 text-white">
      <h2 className="flex items-center gap-2 text-lg font-bold"><FiLock /> Zoho test · My invoices</h2>
      <p className="mt-1 leading-6 text-blue-100">Only you can see your Zoho invoices. Enrolments appear in the staging CMS. Placing a learner sends real class emails.</p>
    </div>
    {error && <div role="alert" className="space-y-2 rounded-xl bg-amber-50 p-4 text-amber-950">
      <p className="font-semibold">{error}</p>
      {retry && !view && <p>For privacy, the form cleared the client secret and one-time code. Paste the secret again first. If the code was sent or has expired, generate a new one last. Never share either value in chat.</p>}
    </div>}
    {resumable ? <div className={panel}>
      <p role="status">{busy ? 'Resuming your private Zoho connection…' : 'Your connection is saved. Try again when Zoho is available.'}</p>
      <button className={actionStyle} disabled={!!busy} onClick={() => run('status')}>Retry connection</button>
      <Disconnect remembered busy={!!busy} clear={() => run('disconnect')} />
    </div> : view === undefined ? <p role="status">{error ? 'Refresh this page to retry.' : 'Checking your private session…'}</p> :
      !view ? <form className={panel} onSubmit={connect} method="post" autoComplete="off">
        <h3 className="text-lg font-bold">Connect your test business</h3>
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
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
            <input type="checkbox" name="remember" className="mt-1 h-4 w-4 shrink-0" />
            <span><strong className="block text-blue-950">Remember this browser</strong>
              <span className="mt-1 block leading-6 text-slate-700">On a personal device, renew Zoho automatically and save confirmed Admissions steps for your account. Staging encrypts your connection, invoice identifiers and practice progress. Disconnecting or 30 days of inactivity ends access.</span>
              <span className="mt-1 block text-slate-600">Leave unchecked for a one-hour test.</span>
            </span>
          </label>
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
        <p className={muted}>Check the business name before starting. The test reads the paid invoice list. Earlier payments stay hidden unless you enter an exact invoice number.</p>
        {view.remembered && <p className="rounded-xl bg-blue-50 p-3 text-blue-950">Confirming will remember this browser for your account. It replaces any previous browser connection and clears its saved practice.</p>}
        <div className="flex flex-wrap gap-3">
          <button type="button" className={actionStyle} disabled={!!busy} onClick={() => run('confirm', { confirmation: view.confirmation })}>
            {busy === 'confirm' ? 'Checking paid invoices…' : 'Confirm and start private test'}
          </button>
          <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 font-semibold" disabled={!!busy} onClick={() => run('disconnect')}>Cancel connection</button>
        </div>
      </div> : <div className={panel}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h3 className="break-words text-lg font-bold">{view.organization}</h3>
            <p className={muted}>Organisation ending {view.ending} · {view.remembered ? 'This browser is remembered · Automatic renewal on' :
              'Session ends at ' + time(view.expiresAt)}</p></div>
          <Disconnect remembered={!!view.remembered} busy={!!busy} clear={() => run('disconnect')} />
        </div>
        {view.remembered && <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-blue-950">
          <h3 className="font-bold">Keep checking for payments when you sign out</h3>
          <p>Move this test business and saved progress to encrypted server storage. Shared mode gives Admissions admins and Customer Support access to paid invoice numbers, payer names, amounts and enrolment progress. Only you can manage the connection or look up older invoices.</p>
          <div className="flex flex-wrap gap-3">
            <button className={actionStyle} disabled={!!busy} onClick={() => activate(true)}>Enable shared mode</button>
            <button className="rounded-lg border border-blue-300 bg-white px-3 py-2 font-semibold" disabled={!!busy}
              onClick={() => activate(false)}>Enable background checks privately</button>
          </div>
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4">
          <div><p role="status" className="font-bold">{busy === 'sync' ? 'Checking Zoho…' : error ? 'Check paused · Last results shown' : 'Watching for payments'}</p>
            <p className={muted}>Started {time(view.started)} · Last checked {time(view.checked)}</p>
            {!error && <p className={muted}>Checks every {(view.nextCheck - view.checked) / 1000} seconds while visible.</p>}</div>
          <button className={actionStyle + ' inline-flex items-center gap-2'} disabled={!!busy || now < view.checked + 15000}
            onClick={() => run('sync')}><FiRefreshCw /> Check now</button>
        </div>
        <PrivateAdmissions onChanged={() => void run('status')} key={view.started} rows={view.rows} now={now} busy={busy} remembered={!!view.remembered} cms={cms}
          lookup={number => run('lookup', { number, started: view.started })}
          save={edit => { void run('practice', edit); }} />
        <p className={muted}>Zoho supplies the payment status. Disconnecting leaves CMS enrolments and email logs in place. {view.remembered ?
          'To resume an unfinished placement, choose In progress. Disconnect clears this connection and private progress.' :
          'Disconnecting or ending this session clears your practice.'}</p>
      </div>}
  </section>;
}

function Disconnect({ remembered, busy, clear }: { remembered: boolean; busy: boolean; clear: () => void }) {
  const [warning, setWarning] = useState(false);
  const style = 'rounded-lg border border-slate-300 px-3 py-2 font-semibold';
  if (!warning) return <button className={style} disabled={busy}
    onClick={() => remembered ? setWarning(true) : clear()}>Disconnect</button>;
  return <div className="w-full space-y-2 rounded-xl bg-amber-50 p-3 text-amber-950">
    <p role="alert">Disconnecting clears private invoice links and samples. Enrolments, class placements and email logs remain on staging. Sign out to resume later.</p>
    <div className="flex flex-wrap gap-2">
      <button className={style + ' bg-white'} disabled={busy} onClick={() => setWarning(false)}>Keep connection</button>
      <button className={style + ' bg-red-700 text-white'} disabled={busy} onClick={clear}>Disconnect and clear progress</button>
    </div>
  </div>;
}

function Field({ title, name, secret }: { title: string; name: string; secret?: boolean }) {
  return <label className="block min-w-0 font-medium">{title}
    <input required name={name} type={secret ? 'password' : 'text'} autoComplete={secret ? 'new-password' : 'off'}
      autoCapitalize="none" spellCheck={false} maxLength={1024} className={inputStyle + ' mt-1'} />
  </label>;
}
