'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/lib/hooks/useAuth';
import { ProfileMenu } from '@/components/AccountNavigation';
import { workspaceHome, roleLabel } from '@/lib/workspaces';

export default function Account() {
  const { user, isLoading, logout } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!isLoading && !user) router.replace('/login'); }, [user, isLoading, router]);
  if (!user) return null;
  return <main className="mx-auto max-w-2xl px-5 py-10 text-slate-900">
    <ProfileMenu signOut={logout} />
    {user.role === 'STAFF' && <p className="my-4 rounded-xl bg-amber-50 p-4">Ask a Super-admin to review your Staff access and assign a workspace.</p>}
    {user.role === 'STUDENT' && <p className="my-4">Your learning workspace is not available yet.</p>}
    {workspaceHome(user.role) !== '/account' && <Link className="text-sm text-blue-700"  href={workspaceHome(user.role)}>Back to dashboard</Link>}
    <h1 className="mt-6 text-2xl font-bold">My Account</h1>
    <dl className="my-6 divide-y border-y border-slate-200">
      {Object.entries({
        Name: user.firstName + ' ' + user.lastName,
        Email: user.email,
        Roles: user.roleSlugs?.map(roleLabel).join(', ') || roleLabel(user.role),
        'Two-factor authentication': user.mfaEnabledAt ? 'Enabled' : 'Not enabled',
      }).map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-2 py-4">
        <dt className="font-semibold">{label}</dt><dd className="break-all">{value}</dd>
      </div>)}
    </dl>
    <Link href="/account/security" className="font-semibold text-blue-700">Account Security</Link>
  </main>;
}
