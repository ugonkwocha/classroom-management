'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/hooks/useAuth';
import { LoginForm } from '@/components/LoginForm';
import { getAuthenticatedHome } from '@/lib/parent-access';

export default function LoginPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading, user } = useAuth();

  useEffect(() => {
    if (isAuthenticated && !isLoading) {
      router.push(user?.mfaSetupRequired ? '/account/security' : getAuthenticatedHome(user?.roleSlugs));
    }
  }, [isAuthenticated, isLoading, router, user?.roleSlugs, user?.mfaSetupRequired]);

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-center">
          <div className="mb-4 inline-block h-12 w-12 animate-spin rounded-full border-b-2 border-blue-600"></div>
          <p className="text-sm font-medium text-slate-600">Loading...</p>
        </div>
      </main>
    );
  }

  if (isAuthenticated) {
    return null;
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 sm:px-6 lg:px-8">
      <LoginForm />
    </main>
  );
}
