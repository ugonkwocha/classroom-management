'use client';

import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

type Filters = Record<string, string | boolean>;
const Context = createContext<[Filters, Dispatch<SetStateAction<Filters>>] | null>(null);
const reloadKey = 'academy:directory-reload';

// Only filters survive navigation. Never cache search results, records or edit forms here.
function restore(owner: string): Filters {
  try {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    const saved = JSON.parse(sessionStorage.getItem(reloadKey) || 'null');
    if (navigation?.type === 'reload' && saved?.owner === owner && Date.now() - saved.at < 30000) {
      return saved.filters ?? {};
    }
  } catch { /* Storage may be disabled. */ }
  return {};
}

export function DirectoryState({ owner, children }: { owner: string; children: ReactNode }) {
  const [filters, setFilters] = useState(() => restore(owner));
  useEffect(() => {
    try { sessionStorage.removeItem(reloadKey); } catch { /* Memory-only mode. */ }
    function saveForReload(event: PageTransitionEvent) {
      if (event.persisted) return;
      const url = new URL(window.location.href);
      const register = url.pathname === '/admissions' && ['enrollments', 'waitlist'].includes(url.searchParams.get('view'));
      const tab = register ? 'enrollments' : url.pathname === '/' && url.searchParams.get('tab');
      if (!tab) return;
      const active = Object.fromEntries(Object.entries(filters).filter(([key]) => key.startsWith(tab + '.')));
      if (!Object.keys(active).length) return;
      try {
        sessionStorage.setItem(reloadKey, JSON.stringify({ owner, filters: active, at: Date.now() }));
      } catch { /* Memory-only mode. */ }
    }
    function stopSaving() {
      window.removeEventListener('pagehide', saveForReload);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === 'academyWorkspaceChanged') stopSaving();
    }
    window.addEventListener('pagehide', saveForReload);
    window.addEventListener('academyWorkspaceChanged', stopSaving);
    window.addEventListener('storage', onStorage);
    return () => {
      stopSaving();
      window.removeEventListener('academyWorkspaceChanged', stopSaving);
      window.removeEventListener('storage', onStorage);
    };
  }, [filters, owner]);
  return <Context.Provider value={[filters, setFilters]}>{children}</Context.Provider>;
}

export function useDirectoryFilter<T extends string | boolean>(key: string, initial: T) {
  const [filters, update] = useContext(Context);
  const value = typeof filters[key] === typeof initial ? filters[key] as T : initial;
  return [value, (next: T) => update(old => ({ ...old, [key]: next }))] as const;
}

// Opening a row adds one history entry. Closing a pasted bookmark has no list entry to go back to.
export function showRecord(tab: 'students' | 'families', id: string) {
  const field = tab === 'students' ? 'id' : 'familyId';
  window.history.pushState({ directory: tab }, '', '/?tab=' + tab + '&' + field + '=' + encodeURIComponent(id));
}

export function closeRecord(tab: 'students' | 'families') {
  if (window.history.state?.directory === tab) window.history.back();
  else window.history.replaceState(null, '', '/?tab=' + tab);
}
