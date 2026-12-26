'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FiLock, FiRefreshCw, FiUsers } from 'react-icons/fi';
import { actionStyle } from '@/components/OperationalWorkspace';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import { connectionEndpoint, type InvoiceAccess } from '@/lib/admissions-connection';
import type { TrialView } from '@/lib/zoho-invoice-trial';
import type { CmsRequest, CmsResult } from '@/lib/zoho-admissions';
import PrivateAdmissions from './PrivateAdmissions';

type Snapshot = { view: TrialView; failure?: string; access: InvoiceAccess };
type Result = Snapshot & { changed?: boolean; error?: string; directory?: CmsResult; foundKey?: string };
const time = (stamp: number) => new Date(stamp).toLocaleString('en-GB',
  { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const outline = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-800 disabled:opacity-50';

export default function ConnectedInvoices({ access, refreshAccess }: {
  access: InvoiceAccess; refreshAccess: () => Promise<unknown>;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState('');
  const [warning, setWarning] = useState('');
  const [problem, setProblem] = useState('');
  const [now, setNow] = useState(Date.now);
  const pending = useRef(false);
  const sequence = useRef(0);
  const run = useCallback(async (action: string, input = {}) => {
    if (pending.current) return;
    const read = action === 'view';
    const stamp = ++sequence.current;
    if (!read) {
      pending.current = true;
      setBusy(action);
      setProblem('');
    }
    try {
      const response = await fetchWithAuth(connectionEndpoint, { cache: 'no-store',
        ...(!read && { method: 'POST', body: JSON.stringify({ ...input, action, accessKey: access.accessKey }) }) });
      const result: Result = await response.json();
      if (stamp !== sequence.current) return;
      if (result.changed || result.access && result.access.accessKey !== access.accessKey ||
        [401, 403, 404].includes(response.status)) {
        setSnapshot(undefined);
        setWarning('');
        await refreshAccess();
        return;
      }
      if (!response.ok) {
        if (read) setSnapshot(undefined);
        setProblem(result.error || 'Refresh to check the latest saved step.');
        if (action === 'cms') return { directory: { error: result.error } as CmsResult };
        return;
      }
      setSnapshot(result);
      if (read) setProblem('');
      return { directory: result.directory, foundKey: result.foundKey };
    } catch {
      if (stamp !== sequence.current) return;
      if (read) setSnapshot(undefined);
      setProblem('The queue is unavailable. Check your connection and refresh before trying again.');
    } finally {
      if (!read) { pending.current = false; setBusy(''); }
    }
  }, [access.accessKey, refreshAccess]);
  const cms = useCallback(async (input: CmsRequest) => (await run('cms', input))?.directory, [run]);
  useEffect(() => {
    const reload = () => { if (!document.hidden) void run('view'); };
    reload();
    const poll = setInterval(reload, 15000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    document.addEventListener('visibilitychange', reload);
    window.addEventListener('pageshow', reload);
    return () => {
      clearInterval(poll); clearInterval(clock);
      document.removeEventListener('visibilitychange', reload);
      window.removeEventListener('pageshow', reload);
    };
  }, [run]);
  if (!snapshot) return <div role="status">{problem || 'Opening the invoice queue…'}
    {problem && <button className={outline} onClick={() => run('view')}>Refresh</button>}</div>;
  const { view, failure, access: rights } = snapshot;
  if (now >= view.expiresAt) return <p role="status">Sign in again to continue.</p>;
  const { shared, owner, canEnrol } = rights;
  const change = shared ? 'Switch to private' : 'Switch to shared';
  return <section className="min-w-0 space-y-4 text-sm text-slate-900" aria-label="Staging paid invoices">
    <div className="rounded-2xl bg-[#082850] p-5 text-white">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">{shared ? <FiUsers /> : <FiLock />}
          {shared ? 'Shared paid invoices' : 'Private paid invoices'}</h2>
        {owner && <button className={outline} disabled={!!busy} onClick={() => setWarning('visibility')}>{change}</button>}
      </div>
      <p className="mt-2 text-blue-100">{shared ? 'Admin and Customer Support share this queue. Anyone with permission can continue a saved step.' :
        'Only you can open this invoice queue. Existing CMS enrolments and class records stay visible to authorised staff.'}</p>
      <p className="mt-1 text-blue-100">Staging test · Placing a learner sends real class emails.</p>
    </div>
    {owner && warning && <div role="alert" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
      <p>{warning === 'disconnect' ? 'Disconnect the test business and clear saved invoice links and samples? The CMS keeps enrolments, purchases and email logs.' :
        shared ? 'Hide this queue from all other accounts? Background checks continue. CMS purchases and enrolments remain available.' :
          'Share current and future paid invoices with Admin and Customer Support? They will see invoice numbers, payer names, amounts and enrolment progress.'}</p>
      <div className="flex flex-wrap gap-2">
        <button className={outline} disabled={!!busy} onClick={() => setWarning('')}>Cancel</button>
        <button className={actionStyle} disabled={!!busy} onClick={() => run(warning, { shared: !shared, confirmed: true })}>
          {warning === 'disconnect' ? 'Disconnect and clear queue' : shared ? 'Make private' : 'Share invoices'}</button>
      </div>
    </div>}
    {problem && <p className="rounded-xl bg-amber-50 p-4 text-amber-950" role="alert">{problem}</p>}
    <div className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4">
        <div className="min-w-0 space-y-1">
          <h3 className="break-words font-bold">{view.organization}</h3>
          <p className="font-semibold text-slate-800" role="status">{failure ? 'Zoho check failed · Showing the last verified list' : 'Background checks on'}</p>
          <p className="text-slate-600">Last checked {time(view.checked)}{failure !== 'reconnect' && ' · Next check ' + time(view.nextCheck)}</p>
          {failure === 'reconnect' && <p className="text-amber-900">The connection owner needs to reconnect the test business.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={outline} disabled={!!busy} onClick={() => run('view')}><FiRefreshCw /> Refresh queue</button>
          {owner && <button className={actionStyle} disabled={!!busy || now < view.checked + 30000} onClick={() => run('sync')}>
            {busy === 'sync' ? 'Checking…' : 'Check Zoho now'}</button>}
        </div>
      </div>
      {!canEnrol && <p className="rounded-xl bg-blue-50 p-3 text-blue-950">You can review matches and place enrolled learners. Ask Admin or a designated Support officer to confirm new enrolments.</p>}
      <PrivateAdmissions onChanged={() => void run('view')} access={rights} rows={view.rows} now={now} busy={busy} remembered cms={cms}
        lookup={number => run('lookup', { number })} save={edit => { void run('practice', edit); }} />
      {owner && <button className="min-h-10 text-sm font-semibold text-red-700" disabled={!!busy}
        onClick={() => { setWarning('disconnect'); window.scrollTo({ top: 0 }); }}>Disconnect test business</button>}
    </div>
  </section>;
}
