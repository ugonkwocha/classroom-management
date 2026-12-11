'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/hooks/useAuth';
import { Modal } from '@/components/ui/Modal';

type Policy = { slug: string; label: string; baseline: string | null; mfaRequiredAt: string | null; updatedAt: string };
const endpoint = '/api/auth/mfa/policy';
const format = (date: string) => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const field = 'mt-2 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2';

export function MfaPolicySettings() {
  const { user } = useAuth();
  const [roles, setRoles] = useState<Policy[]>([]);
  const [editing, setEditing] = useState<Policy | null>(null);
  const [mode, setMode] = useState('scheduled');
  const [date, setDate] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    fetch(endpoint, { cache: 'no-store' }).then(async res => {
      if (!res.ok) throw new Error();
      setRoles(await res.json());
    }).catch(() => setError('Unable to load security requirements. Reload to try again.'));
  }, []);

  function edit(role: Policy | null) {
    setEditing(role);
    setMode('scheduled');
    setPassword('');
    setError('');
    setDate('');
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const deadline = mode === 'scheduled' ? new Date(date) : mode === 'now' ? new Date() : null;
    if (mode === 'scheduled' && !(deadline.getTime() > Date.now())) return setError('Choose a future date or select Require now.');
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: editing.slug, updatedAt: editing.updatedAt, deadline, password }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update policy.');
      setRoles(result);
      setNow(Date.now());
      setNotice(editing.label + ' requirements updated.');
      edit(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update policy.'); }
    finally { setBusy(false); setPassword(''); }
  }

  return <section className="mb-6 rounded-lg border border-slate-200 bg-white p-5 text-sm">
    <h2 className="text-lg font-bold">Two-factor authentication</h2>
    <p className="mt-1 text-slate-600">For accounts with multiple roles, the earliest deadline applies. Dates shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
    {!user?.mfaEnabledAt && <p className="mt-4 text-amber-800"><a className="underline" href="/account/security">Enable your own 2FA</a> before managing requirements.</p>}
    {notice && <p role="status" className="mt-3 text-emerald-700">{notice}</p>}
    {!editing && error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
    <ul className="mt-4 divide-y divide-slate-200">
      {roles.map(role => {
        const deadline = [role.mfaRequiredAt, role.baseline].filter(Boolean).sort()[0];
        const locked = role.baseline && Date.parse(role.baseline) <= now;
        return <li key={role.slug} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div><strong>{role.label}</strong>
            <p className="text-slate-600">{!deadline ? 'Optional' : Date.parse(deadline) <= now ? 'Required now' : 'Required from ' + format(deadline)}</p>
            {role.baseline && <p className="text-xs text-slate-500">Coolify requirement: {format(role.baseline)}</p>}
          </div>
          {locked ? <span className="text-slate-500">Managed in Coolify</span> :
            <button disabled={!user?.mfaEnabledAt} onClick={() => edit(role)} aria-label={'Edit ' + role.label + ' requirement'} className="rounded-lg border px-4 py-2 font-semibold text-blue-700 disabled:opacity-50">Edit</button>}
        </li>;
      })}
    </ul>
    <Modal isOpen={!!editing} title={'2FA for ' + (editing?.label || '')} onClose={() => { if (!busy) edit(null); }}>
      {editing && <form className="space-y-4" onSubmit={save}>
        <label className="block font-semibold">Requirement
          <select className={field} value={mode} onChange={e => setMode(e.target.value)}>
            <option value="scheduled">Require from a date</option>
            <option value="now">Require now</option>
            <option value="optional">{editing.baseline ? 'Use Coolify deadline' : 'Optional'}</option>
          </select>
        </label>
        {mode === 'scheduled' && <label className="block font-semibold">Deadline ({Intl.DateTimeFormat().resolvedOptions().timeZone})
          <input className={field} type="datetime-local" required value={date} onChange={e => setDate(e.target.value)} />
        </label>}
        {editing.baseline && <p>Coolify requires 2FA by {format(editing.baseline)}. You can only bring this deadline forward.</p>}
        <p className="text-slate-600">{mode === 'optional' && !editing.baseline ? 'Existing authenticators stay enabled. Other role requirements still apply.' : 'At enforcement, all users in this role must complete setup before continuing, including users already signed in.'}</p>
        <label className="block font-semibold">Your current password
          <input type="password" required autoComplete="current-password" className={field} value={password} onChange={e => setPassword(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" disabled={busy} onClick={() => edit(null)}>Cancel</button>
          <button disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 font-bold text-white">{busy ? 'Saving...' : 'Save requirement'}</button>
        </div>
      </form>}
    </Modal>
  </section>;
}
