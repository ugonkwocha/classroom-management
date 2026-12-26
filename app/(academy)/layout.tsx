'use client';

import { Suspense, useEffect, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SWRConfig } from 'swr';
import { useAuth } from '@/lib/hooks/useAuth';
import { workspaceHome } from '@/lib/workspaces';
import { legacyAdmissionsLink } from '@/lib/admissions-navigation';
import { academyMenu, resolveDestination } from '@/lib/academy-navigation';
import { AdminShell } from '@/components/academy/AdminShell';
import { DirectoryState } from '@/components/academy/DirectoryState';

const loading = <main role="status" className="grid min-h-screen place-items-center bg-slate-50 text-slate-600">Checking access…</main>;
const scopedCache = { provider: () => new Map() };

function Workspace({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const path = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const menu = academyMenu(user?.role);
  const { current, invalid } = resolveDestination(menu, path, params);
  const legacy = path === '/' && legacyAdmissionsLink(user?.role, params.get('tab'));
  const home = legacy || workspaceHome(user?.role);
  const redirect = current ? invalid : path !== home;

  useEffect(() => {
    if (!isLoading && !user?.mfaSetupRequired && redirect) router.replace(home);
  }, [home, isLoading, redirect, router, user?.mfaSetupRequired]);

  // AuthProvider routes required security setup. No page or data effects mount before access is confirmed.
  if (isLoading || !user || user.mfaSetupRequired || redirect) return loading;
  const owner = user.id + '/' + user.role;
  if (!current) return <div key={owner}>{children}</div>;
  return <SWRConfig key={owner} value={scopedCache}>
    <DirectoryState owner={owner}>
      <AdminShell current={current} menu={menu}>{children}</AdminShell>
    </DirectoryState>
  </SWRConfig>;
}

export default function AcademyLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={loading}><Workspace>{children}</Workspace></Suspense>;
}
