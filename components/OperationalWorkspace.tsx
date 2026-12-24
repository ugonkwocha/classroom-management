'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import { useAuth } from '@/lib/hooks/useAuth';
import { workspaceHome } from '@/lib/workspaces';
import { ProfileMenu, SecurityReminder } from '@/components/AccountNavigation';

export const actionStyle = 'rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50';
export const inputStyle = 'min-w-0 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm';
export const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';

export function OperationalWorkspace({ title, access, children }: {
  title: string; access: 'SUPERVISOR' | 'CUSTOMER_SUPPORT'; children: ReactNode;
}) {
  const { user, isLoading, logout } = useAuth();
  const router = useRouter();
  const admin = user?.role === 'ADMIN' || user?.role === 'SUPERADMIN';
  const allowed = user && !user.mfaSetupRequired && (admin || user.role === access);
  useEffect(() => {
    if (!isLoading && !allowed) router.replace(user?.mfaSetupRequired ? '/account/security' : workspaceHome(user?.role));
  }, [isLoading, allowed, router, user]);
  if (!allowed) return <main className="p-8">Checking access…</main>;
  if (admin) return <div className="space-y-5"><SecurityReminder />{children}</div>;
  return <main className="min-h-screen bg-slate-50 text-slate-900">
    <header className="bg-[#06244a] text-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
        <div><p className="text-xs font-bold uppercase tracking-wider text-blue-200">9jacodekids Academy</p>
          <h1 className="mt-1 text-xl font-bold">{title}</h1></div>
        <ProfileMenu signOut={logout} />
      </div>
    </header>
    <div className="mx-auto max-w-6xl space-y-5 px-5 py-6">
      <SecurityReminder />
      {children}
    </div>
  </main>;
}

export async function workspaceRequest(path: string, body?: object, signal?: AbortSignal) {
  const result = await fetchWithAuth(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body) } : { cache: 'no-store', signal });
  const data = await result.json();
  if (!result.ok) throw new Error(data.error || 'Unable to complete request.');
  return data;
}
