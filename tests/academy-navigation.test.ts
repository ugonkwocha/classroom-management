import { describe, expect, it } from 'vitest';
import { academyMenu, resolveDestination } from '@/lib/academy-navigation';

const tabs = ['dashboard', 'confirmed-registrations', 'enrollments', 'students', 'families',
  'teachers', 'programs', 'classes', 'courses', 'program-levels', 'email-templates', 'emails', 'users', 'settings'];

describe('academy navigation', () => {
  it.each(['ADMIN', 'SUPERADMIN'] as const)('resolves every permitted link exactly once for %s', role => {
    const menu = academyMenu(role);
    const links = menu.flatMap(group => group.link ? [group.link, ...group.children] : group.children);
    const hrefs = [...tabs.map(id => '/?tab=' + id), '/admissions', '/supervision'];
    if (role === 'SUPERADMIN') hrefs.push('/?tab=pricing');
    expect(links.map(item => item.href).sort()).toEqual(hrefs.sort());
    expect(menu.every(item => Boolean(item.link) !== Boolean(item.children.length))).toBe(true);
    const admissions = menu.find(item => item.label === 'Admissions');
    expect(admissions.children.map(d => d.label)).toEqual(['Admissions workspace', 'Confirmed Registrations', 'Enrollments']);
    expect(resolveDestination(menu, '/admissions', new URLSearchParams('view=paid')).current)
      .toEqual({ item: admissions.children[0], group: admissions });
    expect(menu.find(item => item.label === 'People').children.map(d => d.label)).toEqual(['Students', 'Families', 'Tutors']);
    for (const link of links) {
      const url = new URL(link.href, 'https://example.invalid');
      const result = resolveDestination(menu, url.pathname, url.searchParams);
      expect(result.invalid).toBe(false);
      expect(result.current.item).toBe(link);
    }
  });

  it.each(['CUSTOMER_SUPPORT', 'SUPERVISOR', 'STAFF', 'STUDENT', 'TUTOR', 'PARENT'] as const)(
    'never mounts an administrative menu for %s', role => {
      const menu = academyMenu(role);
      expect(menu).toEqual([]);
      expect(resolveDestination(menu, '/', new URLSearchParams('tab=students')).current).toBeUndefined();
    });

  it.each(['reports', 'pricing', 'missing', 'admissions', 'supervision', ''])('handles unavailable tab "%s" safely', tab => {
    const result = resolveDestination(academyMenu('ADMIN'), '/', new URLSearchParams({ tab, id: 'demo' }));
    expect(result.invalid).toBe(true);
    expect(result.current.item.id).toBe('dashboard');
  });

  it('keeps existing student links without overriding an explicit destination', () => {
    const resolve = (params: string) => resolveDestination(academyMenu('ADMIN'), '/', new URLSearchParams(params)).current.item.id;
    expect(resolve('id=demo')).toBe('students');
    expect(resolve('tab=students&id=demo')).toBe('students');
    expect(resolve('tab=teachers&id=demo')).toBe('teachers');
  });
});
