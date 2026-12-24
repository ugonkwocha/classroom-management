'use client';

import { roleLabel } from '@/lib/workspaces';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { FiChevronDown, FiLogOut, FiShield, FiUser } from 'react-icons/fi';
import { useAuth } from '@/lib/hooks/useAuth';

export function ProfileMenu({ signOut }: { signOut: () => void }) {
  const { user } = useAuth();
  const [switchError, setSwitchError] = useState('');
  async function switchTo(workspace: string) {
    setSwitchError('');
    try {
      const response = await fetch('/api/auth/workspace', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace, from: user?.role }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      window.dispatchEvent(new Event('academyWorkspaceChanged'));
      localStorage.setItem('academyWorkspaceChanged', workspace);
      window.location.replace(data.home);
    } catch {
      setSwitchError('Unable to switch. Refresh the page and try again.');
    }
  }
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  if (!user) return null;
  const item = 'flex w-full items-center gap-3 rounded-lg p-3 hover:bg-slate-100';
  return <div ref={root} className="relative shrink-0" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  }} onKeyDown={e => {
    if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
  }}>
    <button ref={trigger} aria-label="Account menu" aria-expanded={open} onClick={() => setOpen(!open)}
      className="flex items-center gap-2 rounded-lg p-1 text-left hover:bg-blue-500/10">
      <span className="grid h-10 w-10 place-items-center rounded-full bg-blue-100 text-blue-700"><FiUser size={19} /></span>
      <span className="hidden max-w-40 sm:block">
        <span className="block truncate text-sm font-bold">{user.firstName} {user.lastName}</span>
        <span className="block text-xs capitalize opacity-75">{roleLabel(user.role)}</span>
      </span>
      <FiChevronDown />
    </button>
    {open && <nav aria-label="My profile" className="absolute right-0 top-full z-40 mt-2 w-56 rounded-lg border border-slate-200 bg-white p-1 text-sm font-semibold text-slate-800 shadow-lg">
      <p className="border-b px-3 py-2 text-xs text-slate-600">Active workspace · {roleLabel(user.role)}</p>
      {!user.mfaSetupRequired && user.roleSlugs?.filter(slug => slug !== user.role.toLowerCase()).map(slug =>
        <button type="button" key={slug} onClick={() => switchTo(slug)} className={item + ' text-left text-blue-700'}>
          Switch to {roleLabel(slug)}
        </button>)}
      {switchError && <p role="alert" className="p-2 text-rose-800">{switchError}</p>}
      {['SUPERADMIN', 'ADMIN'].includes(user.role) && <>
        <Link className={item} href="/supervision">Group supervision</Link>
        <Link className={item} href="/admissions">Admissions</Link>
      </>}
      <Link className={item} href="/account"><FiUser />My Account</Link>
      <Link className={item} href="/account/security"><FiShield />Account Security</Link>
      <button className={item + ' text-red-700'} onClick={signOut}><FiLogOut />Sign Out</button>
    </nav>}
  </div>;
}

export function SecurityReminder() {
  const { user } = useAuth();
  if (!user || user.mfaSetupRequired || (!user.mfaEnrollmentDeadline && (user.mfaEnabledAt ||
    !user.roleSlugs?.some(role => role === 'superadmin' || role === 'admin')))) return null;
  return <section role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
    <div>
      <h2 className="font-bold">Protect your account</h2>
      <p className="mt-1">{user.mfaEnrollmentDeadline
        ? 'Two-factor authentication is required from ' + new Date(user.mfaEnrollmentDeadline).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }) + ' (local time).'
        : 'Add an authenticator app to secure your administrator sign-in.'}</p>
    </div>
    <Link href="/account/security" className="rounded-lg bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700">Set up 2FA</Link>
  </section>;
}
