'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FiArrowLeft, FiDownload, FiLogOut, FiShield } from 'react-icons/fi';
import { useAuth } from '@/lib/hooks/useAuth';
import { getAuthenticatedHome } from '@/lib/parent-access';

type Status = { enabled: boolean; configured: boolean; required: boolean; enrollmentDeadline: string | null; remainingRecoveryCodes: number; events: { id: string; event: string; createdAt: string }[] };
const field = 'mt-2 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-950';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50';

export default function AccountSecurityPage() {
  const { user, isLoading, refreshUser, logout } = useAuth();
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; qrCode: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<'disable' | 'regenerate' | null>(null);

  const load = useCallback(async () => {
    const response = await fetch('/api/auth/mfa', { cache: 'no-store' });
    if (response.status === 401) { router.replace('/login'); return; }
    if (!response.ok) throw new Error('Could not load account security');
    setStatus(await response.json());
  }, [router]);
  useEffect(() => {
    if (!isLoading && !user) router.replace('/login');
    if (user) load().catch(e => setError(e.message));
  }, [isLoading, user, router, load]);
  useEffect(() => {
    if (!codes.length) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [codes.length]);

  async function act(action: string) {
    setBusy(true); setError(''); setMessage(''); setConfirm(null);
    try {
      const response = await fetch('/api/auth/mfa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, password, code }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Request failed');
      setPassword(''); setCode('');
      if (action === 'setup') setSetup(result);
      else {
        setSetup(null); setCodes(result.recoveryCodes || []); setSaved(false);
        setMessage(action === 'disable' ? 'Two-factor authentication disabled. Other sessions have been signed out.' : 'Security settings saved. Other sessions have been signed out.');
        await refreshUser();
      }
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  }

  function downloadCodes() {
    const url = URL.createObjectURL(new Blob([`9jacodekids Academy recovery codes\nAccount: ${user.email}\nEach code can be used once. Keep these private.\n\n${codes.join('\n')}\n`], { type: 'text/plain' }));
    const link = document.createElement('a'); link.href = url; link.download = 'academy-recovery-codes.txt'; link.click(); URL.revokeObjectURL(url);
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
    <div className="mx-auto max-w-2xl">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-5">
        <h1 className="flex items-center gap-2 text-2xl font-bold"><FiShield /> Account security</h1>
        <button className={button} onClick={() => { logout(); router.replace('/login'); }}><FiLogOut /> Sign out</button>
      </header>
      {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-4 text-red-800">{error} <button className="underline" onClick={() => load().catch(e => setError(e.message))}>Retry</button></p>}
      {message && <p role="status" className="mt-5 rounded-lg bg-emerald-50 p-4 text-emerald-800">{message}</p>}
      {!status ? <p className="py-8">Loading security settings...</p> : <>
        <section className="space-y-5 py-6">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Authenticator app</h2><span className={status.enabled ? 'text-emerald-700' : 'text-amber-700'}>{status.enabled ? 'Enabled' : 'Not enabled'}</span></div>
          {!status.configured && <p role="alert" className="text-red-700">Authenticator setup is unavailable until the system operator configures the encryption key.</p>}
          {!status.enabled && status.enrollmentDeadline && <p className="rounded-lg bg-amber-50 p-4 text-amber-900">{status.required ? 'Set up two-factor authentication to continue to your account.' : `Two-factor authentication will be required for your role from ${new Date(status.enrollmentDeadline).toLocaleString()}.`}</p>}
          {codes.length ? <div className="space-y-4">
            <h3 className="font-bold">Save your recovery codes</h3>
            <p className="text-sm text-slate-600">Each code works once if you lose access to your authenticator. These codes will not be shown again. Previous recovery codes no longer work.</p>
            <ul className="grid gap-2 rounded-lg border border-slate-200 bg-white p-4 font-mono text-sm sm:grid-cols-2">{codes.map(value => <li key={value}>{value}</li>)}</ul>
            <button className={button} onClick={downloadCodes}><FiDownload /> Download recovery codes</button>
            <label className="flex items-center gap-2"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} /> I have saved these codes securely</label>
            <button className={`${button} bg-blue-600 text-white`} disabled={!saved} onClick={() => setCodes([])}>Done</button>
          </div> : setup ? <form className="space-y-4" onSubmit={e => { e.preventDefault(); act('enable'); }}>
            <h3 className="font-bold">Connect your authenticator</h3>
            <p className="text-sm text-slate-600">Scan with Google Authenticator, Microsoft Authenticator, or another TOTP app. Setup expires after 10 minutes.</p>
            {/* The QR is generated locally; never send the secret to an external image service. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qrCode} alt="Authenticator setup QR code" width={240} height={240} className="max-w-full" />
            <details><summary className="cursor-pointer text-sm">Manual setup key</summary><p className="mt-2 break-all font-mono text-sm">{setup.secret}</p></details>
            <label className="block text-sm font-semibold">Six-digit authenticator code<input className={field} autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value)} required /></label>
            <div className="flex flex-wrap gap-3"><button className={`${button} bg-blue-600 text-white`} disabled={busy || code.length !== 6}>{busy ? 'Verifying...' : 'Confirm authenticator'}</button><button type="button" className={button} disabled={busy} onClick={() => { setSetup(null); setCode(''); }}>Cancel</button></div>
          </form> : <form className="space-y-4" onSubmit={e => { e.preventDefault(); act('setup'); }}>
            {status.enabled && <p className="text-sm text-slate-600">{status.remainingRecoveryCodes} recovery codes remaining. A replacement authenticator takes effect only after you confirm its code.</p>}
            <label className="block text-sm font-semibold">Current password<input type="password" className={field} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
            {status.enabled && <label className="block text-sm font-semibold">Authenticator or recovery code<input className={field} autoComplete="one-time-code" value={code} maxLength={30} onChange={e => setCode(e.target.value)} required /></label>}
            <div className="flex flex-wrap gap-3">
              <button className={`${button} bg-blue-600 text-white`} disabled={busy || !status.configured || !password || (status.enabled && !code)}>{busy ? 'Saving...' : status.enabled ? 'Replace authenticator' : 'Set up authenticator'}</button>
              {status.enabled && <><button type="button" className={button} disabled={busy || !password || !code} onClick={() => setConfirm('regenerate')}>Replace recovery codes</button><button type="button" className={`${button} text-red-700`} disabled={busy || status.required || !password || !code} onClick={() => setConfirm('disable')}>Disable 2FA</button></>}
            </div>
            {status.enabled && status.required && <p className="text-sm text-slate-600">Two-factor authentication is required for your role and cannot be disabled.</p>}
          </form>}
        </section>
        {status.events.length > 0 && <section className="border-t border-slate-200 py-6"><h2 className="mb-3 text-lg font-bold">Recent security activity</h2><ul className="divide-y divide-slate-200">{status.events.map(event => <li key={event.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span className="capitalize">{event.event.toLowerCase().replace(/_/g, ' ')}</span><time className="text-slate-500">{new Date(event.createdAt).toLocaleString()}</time></li>)}</ul></section>}
        {!user?.mfaSetupRequired && !codes.length && <Link className="inline-flex items-center gap-2 text-sm text-blue-700" href={getAuthenticatedHome(user?.roleSlugs)}><FiArrowLeft /> Back to dashboard</Link>}
      </>}
    </div>
    {confirm && <div className="fixed inset-0 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="security-confirm-title"><div className="w-full max-w-md space-y-4 rounded-lg bg-white p-6"><h2 id="security-confirm-title" className="text-lg font-bold">{confirm === 'disable' ? 'Disable two-factor authentication?' : 'Replace recovery codes?'}</h2><p className="text-sm text-slate-600">{confirm === 'disable' ? 'Your next login will use only your password.' : 'All previous recovery codes will stop working.'} Other sessions will be signed out.</p><div className="flex gap-3"><button className={`${button} bg-blue-600 text-white`} onClick={() => act(confirm)}>Confirm</button><button className={button} onClick={() => setConfirm(null)}>Cancel</button></div></div></div>}
  </main>;
}
