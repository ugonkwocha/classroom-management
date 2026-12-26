'use client';

import { useState, useEffect, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { FiBookOpen, FiCalendar, FiSearch, FiUsers } from 'react-icons/fi';
import { useAuth } from '@/lib/hooks/useAuth';
import { OperationalAlerts } from './OperationalAlerts';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import { destinationHref, type Tab, type Destination, type MenuItem } from '@/lib/academy-navigation';
import { ProfileMenu } from '@/components/AccountNavigation';
import { Sidebar } from './Sidebar';
import { useDirectoryFilter } from './DirectoryState';
import type { Class, Course, Student } from '@/types';

type GlobalSearchResult = {
  id: string;
  type: 'student' | 'class' | 'course';
  label: string;
  detail: string;
};

export function AdminShell({ current, menu, children }: {
  current: { item: Destination; group: MenuItem };
  menu: MenuItem[];
  children: ReactNode;
}) {
  const router = useRouter();
  const { logout } = useAuth();
  const { item, group } = current;
  const [, setClassSearch] = useDirectoryFilter<string>('classes.filter', '');
  const [, setArchived] = useDirectoryFilter<boolean>('classes.showArchived', false);
  const [, setCourseSearch] = useDirectoryFilter<string>('courses.filter', '');
  const searchRequest = useRef<AbortController | null>(null);
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
  const [isGlobalSearchLoading, setIsGlobalSearchLoading] = useState(false);
  const [globalSearchError, setGlobalSearchError] = useState('');
  const [searchCatalog, setSearchCatalog] = useState<{
    students: Student[];
    classes: Class[];
    courses: Course[];
  }>({ students: [], classes: [], courses: [] });
  const hasLoadedGlobalSearchRef = useRef(false);
  const globalSearchRef = useRef<HTMLDivElement>(null);
  const globalSearchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        globalSearchInputRef.current?.focus();
      }

      if (event.key === 'Escape') {
        setIsGlobalSearchOpen(false);
      }
    };

    const handleOutsideClick = (event: MouseEvent) => {
      if (globalSearchRef.current && !globalSearchRef.current.contains(event.target as Node)) {
        setIsGlobalSearchOpen(false);
      }
    };

    document.addEventListener('keydown', handleGlobalShortcut);
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      searchRequest.current?.abort();
      document.removeEventListener('keydown', handleGlobalShortcut);
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, []);

  const loadGlobalSearchCatalog = async () => {
    if (hasLoadedGlobalSearchRef.current || isGlobalSearchLoading) return;

    const controller = new AbortController();
    searchRequest.current = controller;
    const get = (url: string) => fetchWithAuth(url, { signal: controller.signal });
    hasLoadedGlobalSearchRef.current = true;
    setIsGlobalSearchLoading(true);
    setGlobalSearchError('');

    try {
      const [studentsResponse, classesResponse, coursesResponse] = await Promise.all([
        get('/api/students'),
        get('/api/classes?archived=false'),
        get('/api/courses'),
      ]);

      if (!studentsResponse.ok || !classesResponse.ok || !coursesResponse.ok) {
        throw new Error('Search data could not be loaded');
      }

      const [students, classes, courses] = await Promise.all([
        studentsResponse.json() as Promise<Student[]>,
        classesResponse.json() as Promise<Class[]>,
        coursesResponse.json() as Promise<Course[]>,
      ]);

      setSearchCatalog({ students, classes, courses });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn('Failed to load global search data:', error);
      hasLoadedGlobalSearchRef.current = false;
      setGlobalSearchError('Search is temporarily unavailable. Click the field to try again.');
    } finally {
      setIsGlobalSearchLoading(false);
    }
  };

  useEffect(() => {
    setGlobalSearchQuery('');
    setIsGlobalSearchOpen(false);
  }, [item.id]);

  const handleTabChange = (tab: Tab) => {
    if (item.id !== tab) router.push(destinationHref(tab));
  };

  const handleLogout = () => {
    logout();
    router.push('/login');
  };

  const normalizedGlobalSearch = globalSearchQuery.trim().toLowerCase();
  const globalSearchResults: GlobalSearchResult[] = normalizedGlobalSearch
    ? [
        ...searchCatalog.students
          .filter((student) =>
            [
              `${student.firstName} ${student.lastName}`,
              student.email,
              student.parentEmail,
              student.parentPhone,
            ].some((value) => value?.toLowerCase().includes(normalizedGlobalSearch))
          )
          .slice(0, 5)
          .map((student) => ({
            id: student.id,
            type: 'student' as const,
            label: `${student.firstName} ${student.lastName}`.trim(),
            detail: student.email || student.parentEmail || 'Student record',
          })),
        ...searchCatalog.classes
          .filter((classItem) =>
            [classItem.name, classItem.slot, classItem.programLevel].some((value) =>
              value?.toLowerCase().includes(normalizedGlobalSearch)
            )
          )
          .slice(0, 5)
          .map((classItem) => ({
            id: classItem.id,
            type: 'class' as const,
            label: classItem.name,
            detail: classItem.slot || 'Class record',
          })),
        ...searchCatalog.courses
          .filter((course) =>
            [course.name, course.description].some((value) =>
              value?.toLowerCase().includes(normalizedGlobalSearch)
            )
          )
          .slice(0, 5)
          .map((course) => ({
            id: course.id,
            type: 'course' as const,
            label: course.name,
            detail: course.description || 'Course record',
          })),
      ].slice(0, 10)
    : [];

  const handleGlobalSearchSelect = (result: GlobalSearchResult) => {
    setGlobalSearchQuery('');
    setIsGlobalSearchOpen(false);
    if (result.type === 'student') {
      const href = '/?tab=students&id=' + encodeURIComponent(result.id);
      if (window.location.pathname + window.location.search !== href) router.push(href);
    } else if (result.type === 'class') {
      setClassSearch(result.label);
      setArchived(false);
      handleTabChange('classes');
    } else {
      setCourseSearch(result.label);
      handleTabChange('courses');
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb] text-slate-900 lg:pl-64">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="flex min-h-[4.5rem] items-center gap-2 px-3 py-3 sm:gap-4 sm:px-6 xl:px-8">
          <Sidebar current={current} menu={menu} signOut={handleLogout} />
          <div className="min-w-0 flex-1">
            <p className="hidden items-center gap-2 text-xs font-medium text-slate-500 sm:flex">
              {group.section}
              {group.label !== item.label && <><span aria-hidden>/</span>{group.label}</>}
            </p>
            <h1 aria-live="polite" className="text-sm font-bold leading-tight text-slate-950 [overflow-wrap:anywhere] min-[380px]:text-base sm:mt-1 sm:text-xl">
              {item.label}
            </h1>
          </div>

          <div
            ref={globalSearchRef}
            className="relative hidden w-[26vw] max-w-xs items-center rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-500 shadow-sm md:flex xl:w-[29vw] xl:max-w-sm 2xl:max-w-md"
          >
            <FiSearch className="mr-3 h-5 w-5 text-slate-400" />
            <input
              ref={globalSearchInputRef}
              type="search"
              placeholder="Quick search"
              title="Search students, classes, and courses"
              value={globalSearchQuery}
              onFocus={() => {
                setIsGlobalSearchOpen(true);
                void loadGlobalSearchCatalog();
              }}
              onChange={(event) => {
                setGlobalSearchQuery(event.target.value);
                setIsGlobalSearchOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && globalSearchResults[0]) {
                  event.preventDefault();
                  handleGlobalSearchSelect(globalSearchResults[0]);
                }
              }}
              aria-label="Search students, classes, and courses"
              role="combobox"
              aria-controls="global-search-results"
              aria-autocomplete="list"
              aria-expanded={isGlobalSearchOpen}
              className="min-w-0 w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
            />
            <span className="ml-3 hidden xl:inline text-xs text-slate-400">⌘K</span>
            {isGlobalSearchOpen && (globalSearchQuery.trim() || isGlobalSearchLoading || globalSearchError) && (
              <div
                id="global-search-results"
                className="absolute right-0 top-full min-w-[18rem] z-50 mt-2 max-h-96 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl"
              >
                {isGlobalSearchLoading ? (
                  <p className="px-3 py-4 text-center text-sm text-slate-500">Loading search...</p>
                ) : globalSearchError ? (
                  <button
                    type="button"
                    onClick={() => void loadGlobalSearchCatalog()}
                    className="w-full rounded-lg px-3 py-4 text-center text-sm text-rose-600 hover:bg-rose-50"
                  >
                    {globalSearchError}
                  </button>
                ) : globalSearchResults.length ? (
                  globalSearchResults.map((result) => {
                    const ResultIcon = result.type === 'student'
                      ? FiUsers
                      : result.type === 'class'
                      ? FiCalendar
                      : FiBookOpen;
                    return (
                      <button
                        key={`${result.type}-${result.id}`}
                        type="button"
                        onClick={() => handleGlobalSearchSelect(result)}
                        className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-blue-50"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                          <ResultIcon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-slate-900">{result.label}</span>
                          <span className="block truncate text-xs text-slate-500">{result.detail}</span>
                        </span>
                        <span className="text-[11px] font-semibold uppercase text-slate-400">{result.type}</span>
                      </button>
                    );
                  })
                ) : (
                  <p className="px-3 py-4 text-center text-sm text-slate-500">No matching records found.</p>
                )}
              </div>
            )}
          </div>
          <OperationalAlerts onNavigate={handleTabChange} />
          <ProfileMenu signOut={handleLogout} />
        </div>
      </header>
      <main className="px-4 py-6 sm:px-6 xl:px-8">{children}</main>
    </div>
  );
}
