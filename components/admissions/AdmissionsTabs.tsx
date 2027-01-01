'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { connectionEndpoint, type ConnectionStatus } from '@/lib/admissions-connection';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { FiFileText, FiInbox, FiList, FiLock, FiSearch, FiSettings, FiUsers } from 'react-icons/fi';
import { admissionsView } from '@/lib/admissions-navigation';
import { useAuth } from '@/lib/hooks/useAuth';
import { PERMISSIONS as P } from '@/lib/permissions';

const loading = () => <p role="status" className="p-4 text-sm text-slate-600">Opening Admissions…</p>;
const ZohoTest = dynamic(() => import('./ZohoTest'), { ssr: false, loading });
const ConnectedInvoices = dynamic(() => import('./ConnectedInvoices'), { ssr: false, loading });
const PaidInvoices = dynamic(() => import('./PaidInvoices'), { loading });
const Registrations = dynamic(() => import('./Registrations'), { loading });
const PlacementTasks = dynamic(() => import('./GroupPlacement').then(m => m.PlacementTasks), { loading });
const Register = dynamic(() => import('@/components/EnrollmentManagement').then(m => m.EnrollmentManagement), { loading });
const Registration = dynamic(() => import('@/components/ConfirmedRegistrationsManagement')
  .then(m => m.ConfirmedRegistrationsManagement), { loading });

const link = (active: boolean) => 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold ' +
  (active ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100');
const tools = [
  ['families', 'CMS families', FiUsers],
  ['wordpress', 'WordPress registrations', FiFileText],
  ['returning', 'Returning family payment', FiInbox],
] as const;

export default function AdmissionsTabs({ children, trials }: { children: React.ReactNode; trials: boolean }) {
  const { user, hasPermission } = useAuth();
  const params = useSearchParams();
  const { data: status, mutate, error } = useSWR<ConnectionStatus>(
    trials && user && hasPermission(P.MANAGE_ADMISSIONS) ? ['invoice-access', user.id, user.role] : null,
    async () => {
      const res = await fetchWithAuth(connectionEndpoint + '?access=1', { cache: 'no-store' });
      if (!res.ok) throw new Error('Access check failed');
      return res.json();
    }, { refreshInterval: 15000, revalidateOnFocus: true, shouldRetryOnError: false });
  const access = !error && status?.access;
  const view = user && admissionsView(user.role, params.get('view'), trials, !!access);
  if (!user || !view) return null;
  const admin = hasPermission(P.READ_ENROLLMENTS);
  const showInvoices = trials && (!!access || user.role === 'SUPERADMIN');
  const finder = tools.some(([key]) => key === view);
  const register = view === 'enrollments' || view === 'waitlist';
  const selected = (active: boolean) => active ? 'page' as const : undefined;

  return <div className="min-w-0 space-y-4 text-slate-950">
    <nav aria-label="Admissions tools" className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
      {trials && <Link href="/admissions?view=registrations" aria-current={selected(view === 'registrations')}
        className={link(view === 'registrations')}><FiFileText aria-hidden /> Registrations</Link>}
      {showInvoices && <Link href="/admissions?view=zoho" aria-current={selected(view === 'zoho')} className={link(view === 'zoho')}>
        {access?.shared ? <FiUsers aria-hidden /> : <FiLock aria-hidden />} Paid invoices
        <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-xs text-blue-900">{access?.shared ? 'Shared' : 'Private'}</span>
      </Link>}
      <Link href="/admissions?view=enrollments" aria-current={selected(register || (!admin && finder))}
        className={link(register || (!admin && finder))}><FiList aria-hidden /> Enrollments</Link>
      {hasPermission(P.READ_CONFIRMED_REGISTRATIONS) && <Link href="/admissions?view=history"
        aria-current={selected(view === 'history')} className={link(view === 'history')}><FiFileText aria-hidden /> Import history</Link>}
      {admin && <Link href="/admissions?view=families" aria-current={selected(finder)}
        className={link(finder) + ' sm:ml-auto'}><FiSearch aria-hidden /> Find family or registration</Link>}
      {trials && !showInvoices && <Link href="/admissions?view=paid" aria-current={selected(view === 'paid')}
        className={link(view === 'paid')}><FiInbox aria-hidden /> Paid invoices
        <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-xs text-amber-950">Practice only</span></Link>}
    </nav>
    {admin && finder && <nav className="flex flex-wrap gap-x-4 gap-y-1 border-b border-slate-200" aria-label="Find a family or registration">
      {tools.map(([key, name, Icon]) => admissionsView(user.role, key, trials) === key &&
        <Link key={key} href={'/admissions?view=' + key} aria-current={selected(view === key)}
          className={'inline-flex min-h-11 items-center gap-2 border-b-2 px-1 text-sm font-semibold ' +
            (view === key ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600 hover:text-blue-700')}>
          <Icon aria-hidden />{name}
        </Link>)}
    </nav>}
    {view === 'zoho' && (error ? <p role="alert">Unable to check access. <button className="underline" onClick={() => mutate()}>Retry</button></p> :
      !status ? loading() : access ? <ConnectedInvoices key={access.accessKey + user.id + user.role} access={access} refreshAccess={mutate} /> :
      status.configured ? <UnavailableConnection resetKey={status.resetKey} refreshAccess={mutate} /> :
        <ZohoTest refreshAccess={mutate} />)}
    {view === 'paid' && <PaidInvoices />}
    {view === 'registrations' && <Registrations key={user.id} userId={user.id} admin={admin} access={access || undefined} />}
    {view === 'families' && children}
    {register && admin && <Register unified={trials} viewMode={view === 'waitlist' ? 'WAITLIST' : 'ALL'} />}
    {register && !admin && <>
      {trials && <nav aria-label="Learner placement" className="flex gap-1 rounded-xl border bg-white p-1 text-sm">
        <Link className={link(view === 'enrollments')} href="/admissions?view=enrollments">Find a family</Link>
        <Link className={link(view === 'waitlist')} href="/admissions?view=waitlist">Waitlist</Link>
      </nav>}
      {trials && view === 'waitlist' && <PlacementTasks mode="waiting" />}
      {children}
    </>}
    {admin && (view === 'wordpress' || view === 'returning' || view === 'history') && <>
      {view !== 'history' && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blue-50 px-4 py-3 text-sm leading-relaxed text-blue-950">
        <p className="min-w-0 flex-1 basis-64">{showInvoices && 'For a Zoho payment, start in Paid invoices. '}{view === 'wordpress' ? 'Search anytime. Import only after Admin confirms payment.' : 'Record a confirmed payment here only if it hasn’t already been entered.'}</p>
        {view === 'wordpress' && hasPermission(P.MANAGE_FORM_MAPPINGS) &&
          <Link className="inline-flex min-h-10 items-center gap-2 font-bold text-blue-800 hover:underline" href="/?tab=form-mappings">
            <FiSettings aria-hidden /> Form Mappings
          </Link>}
      </div>}
      <Registration key={view} activeTab={view === 'wordpress' ? 'import' : view === 'returning' ? 'existing-family' : 'history'}
        canEditPayments={hasPermission(P.UPDATE_CONFIRMED_REGISTRATION)}
        canManageOverrides={hasPermission(P.OVERRIDE_CLOSED_BATCH_ENROLLMENT)} />
    </>}
    {showInvoices && view !== 'registrations' && <div className="flex flex-wrap items-center gap-x-4 text-sm text-slate-600">
      {view === 'paid' ? <Link href="/admissions?view=zoho" className="py-3 font-semibold text-blue-700 hover:underline">Return to paid invoices</Link> :
        <Link href="/admissions?view=paid" className="py-3 font-semibold text-blue-700 hover:underline">Practice with sample invoices</Link>}
      <span>Practice is shared with staging staff and uses fictional records.</span>
    </div>}
  </div>;
}

function UnavailableConnection({ resetKey, refreshAccess }: { resetKey?: string; refreshAccess: () => Promise<unknown> }) {
  async function reset() {
    if (!window.confirm('Disconnect the suspended test business and clear its invoice queue? CMS enrolments and email logs remain.')) return;
    await fetchWithAuth(connectionEndpoint, { method: 'POST', body: JSON.stringify({
      action: 'disconnect', accessKey: resetKey, confirmed: true,
    }) });
    await refreshAccess();
  }
  return <div className="rounded-xl bg-amber-50 p-4 text-amber-950">
    {resetKey ? <>The connection is paused because your account changed. <button className="font-semibold underline"
      onClick={reset}>Disconnect to set it up again</button></> : 'This test connection is private to its owner.'}
  </div>;
}
