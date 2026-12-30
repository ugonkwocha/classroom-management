import { describe, expect, it } from 'vitest';
import { academyMenu, destinationHref, resolveDestination } from '@/lib/academy-navigation';

import { admissionsView, legacyAdmissionsLink } from '@/lib/admissions-navigation';

const tabs = ['dashboard', 'form-mappings', 'students', 'families',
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
    expect(admissions.children).toEqual([]);
    expect(admissions.link.href).toBe('/admissions');
    expect(resolveDestination(menu, '/admissions', new URLSearchParams('view=paid')).current)
      .toEqual({ item: admissions.link, group: admissions });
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

describe('unified Admissions', () => {
  it('keeps the private connection and practice data separate', () => {
    expect(admissionsView('SUPERADMIN', null, true)).toBe('zoho');
    expect(admissionsView('SUPERADMIN', 'zoho', false)).toBe('families');
    expect(admissionsView('ADMIN', 'zoho', true)).toBe('families');
    expect(admissionsView('ADMIN', 'zoho', true, true)).toBe('zoho');
    expect(admissionsView('CUSTOMER_SUPPORT', null, true, true)).toBe('zoho');
    expect(admissionsView('CUSTOMER_SUPPORT', 'zoho', false, true)).toBe('families');
    expect(admissionsView('SUPERVISOR', 'zoho', true, true)).toBeNull();
    expect(admissionsView('SUPERVISOR', 'registrations', true)).toBeNull();
    expect(admissionsView('CUSTOMER_SUPPORT', 'zoho', true)).toBe('families');
    for (const role of ['SUPERADMIN', 'ADMIN', 'CUSTOMER_SUPPORT'] as const) {
      expect(admissionsView(role, 'paid', false)).toBe('families');
      expect(admissionsView(role, 'registrations', false)).toBe('families');
      expect(admissionsView(role, 'registrations', true)).toBe('registrations');
      expect(admissionsView(role, 'paid', true)).toBe('paid');
      expect(admissionsView(role, 'waitlist', false)).toBe('waitlist');
      expect(admissionsView(role, 'enrollments', false)).toBe('enrollments');
    }
  });

  it('resolves old links and alerts without granting broader access', () => {
    for (const role of ['ADMIN', 'SUPERADMIN'] as const) {
      expect(legacyAdmissionsLink(role, 'enrollments')).toBe(destinationHref('enrollments'));
      expect(legacyAdmissionsLink(role, 'confirmed-registrations')).toBe('/admissions?view=wordpress');
      for (const view of ['wordpress', 'history', 'returning']) expect(admissionsView(role, view, false)).toBe(view);
    }
    expect(destinationHref('import-history')).toBe('/admissions?view=history');
    expect(destinationHref('waitlist')).toBe('/admissions?view=waitlist');
    for (const view of ['wordpress', 'history', 'returning']) expect(admissionsView('CUSTOMER_SUPPORT', view, true)).toBe('families');
    for (const role of ['CUSTOMER_SUPPORT', 'TUTOR', 'PARENT', 'STUDENT', 'SUPERVISOR', 'STAFF'] as const) {
      expect(legacyAdmissionsLink(role, 'confirmed-registrations')).toBeNull();
      expect(legacyAdmissionsLink(role, 'enrollments')).toBeNull();
      if (role !== 'CUSTOMER_SUPPORT') expect(admissionsView(role, 'paid', true)).toBeNull();
    }
  });
});
