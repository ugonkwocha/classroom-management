import {
  FiBookOpen, FiCalendar, FiDollarSign, FiEye, FiGrid, FiMail,
  FiSettings, FiUserPlus, FiUsers,
} from 'react-icons/fi';
import type { IconType } from 'react-icons';
import type { UserRole } from '@/types';
import { hasPermission, PERMISSIONS as P } from '@/lib/permissions';

type Permission = (typeof P)[keyof typeof P];
const tab = <T extends string>(id: T, label: string, permission: Permission) =>
  ({ id, label, permission, href: '/?tab=' + id });
const workspace = <T extends string>(id: T, label: string, permission: Permission) =>
  ({ id, label, permission, href: '/' + id });

// Order, breadcrumbs, bookmarks and visibility share this catalogue. API checks still run on the server.
const catalogue = [
  { section: 'Daily work', icon: FiGrid, link: tab('dashboard', 'Dashboard', P.VIEW_DASHBOARD) },
  { section: 'Daily work', icon: FiUserPlus, link: workspace('admissions', 'Admissions', P.MANAGE_ADMISSIONS) },
  { section: 'Daily work', icon: FiUsers, label: 'People', children: [
    tab('students', 'Students', P.READ_STUDENTS),
    tab('families', 'Families', P.READ_FAMILIES),
    tab('teachers', 'Tutors', P.READ_TEACHERS),
  ] },
  { section: 'Teaching', icon: FiCalendar, label: 'Group classes', children: [
    tab('programs', 'Programs', P.READ_PROGRAMS),
    tab('classes', 'Classes', P.READ_CLASSES),
  ] },
  { section: 'Teaching', icon: FiEye, link: workspace('supervision', 'Group supervision', P.OBSERVE_GROUPS) },
  { section: 'Teaching', icon: FiBookOpen, label: 'Learning', children: [
    tab('courses', 'Courses', P.READ_COURSES),
    tab('program-levels', 'Program Levels', P.UPDATE_COURSE),
  ] },
  { section: 'Operations', icon: FiDollarSign, label: 'Finance', children: [
    tab('pricing', 'Pricing', P.MANAGE_PRICING),
  ] },
  { section: 'Operations', icon: FiMail, label: 'Communications', children: [
    tab('email-templates', 'Email Templates', P.READ_EMAIL_TEMPLATES),
    tab('emails', 'Email Logs', P.READ_EMAIL_LOGS),
  ] },
  { section: 'Operations', icon: FiSettings, label: 'Administration', children: [
    tab('users', 'Users', P.READ_USERS),
    tab('form-mappings', 'Form Mappings', P.MANAGE_FORM_MAPPINGS),
    tab('settings', 'Settings', P.MANAGE_COURSE_CERTIFICATE_TEMPLATES),
  ] },
];

type Group = (typeof catalogue)[number];
export type Destination = NonNullable<Group['link']> | NonNullable<Group['children']>[number];
export type Tab = Exclude<Destination['id'], 'admissions' | 'supervision'> | 'enrollments' | 'waitlist' | 'import-history';

export function destinationHref(tab: Tab) {
  if (tab === 'import-history') return '/admissions?view=history';
  if (tab === 'enrollments' || tab === 'waitlist') return '/admissions?view=' + tab;
  return '/?tab=' + tab;
}
export type MenuItem = {
  label: string;
  section: string;
  icon: IconType;
  link?: Destination;
  children: Destination[];
};

export function academyMenu(role: UserRole): MenuItem[] {
  if (role !== 'ADMIN' && role !== 'SUPERADMIN') return [];
  const allowed = (item: Destination) => hasPermission(role, item.permission);
  return catalogue.map(({ section, label, icon, link, children }) => ({
    label: label ?? link.label, section, icon,
    link: link && allowed(link) ? link : undefined,
    children: (children ?? []).filter(allowed),
  })).filter(item => item.link || item.children.length);
}

export function requestedTab(params: Pick<URLSearchParams, 'get'>) {
  return params.get('tab') ?? (params.get('id') ? 'students' : 'dashboard');
}

export function resolveDestination(menu: MenuItem[], path: string, params: Pick<URLSearchParams, 'get'>) {
  const tabId = requestedTab(params);
  const destinations = menu.flatMap(group => (group.link ? [group.link, ...group.children] : group.children)
    .map(item => ({ item, group })));
  const match = destinations.find(({ item }) => path === '/'
    ? item.href === '/?tab=' + tabId
    : item.href === path);
  return { current: match ?? destinations.find(({ item }) => item.id === 'dashboard'), invalid: !match };
}
