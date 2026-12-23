import { describe, expect, it } from 'vitest';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { availableWorkspaces, maySendRecovery, workspaceHome } from '@/lib/workspaces';
import { activeBatch, participantLink } from '@/lib/group-supervision';
import { canInviteRole } from '@/lib/user-invitations';
import { managedRoles } from '@/lib/mfa-policy';
import { generateToken, verifyToken } from '@/lib/auth';
import { buildParentDashboardViewModel } from '@/lib/parent-dashboard';

describe('operational role boundaries', () => {
  it.each(['ADMIN', 'SUPERADMIN'] as const)('allows %s to invite and designate operational users', role => {
    expect(hasPermission(role, PERMISSIONS.DESIGNATE_PAYMENT_MATCHING)).toBe(true);
    expect(canInviteRole(role, 'CUSTOMER_SUPPORT')).toBe(true);
    expect(canInviteRole(role, 'SUPERVISOR')).toBe(true);
    expect(canInviteRole(role, 'STAFF')).toBe(false);
    expect(maySendRecovery(role, 'SUPERVISOR')).toBe(true);
    expect(maySendRecovery(role, 'SUPERADMIN')).toBe(false);
  });

  it('keeps new workspaces off the legacy paid, certificate and directory routes', () => {
    const grants = (role: 'STAFF' | 'CUSTOMER_SUPPORT' | 'SUPERVISOR') =>
      Object.values(PERMISSIONS).filter(key => hasPermission(role, key)).sort();
    expect(grants('STAFF')).toEqual([]);
    expect(grants('CUSTOMER_SUPPORT')).toEqual(['CREATE_FAMILY', 'MANAGE_ADMISSIONS', 'PREPARE_COMPLETION']);
    expect(grants('SUPERVISOR')).toEqual(['OBSERVE_GROUPS']);
    expect(managedRoles).toEqual(expect.arrayContaining(['supervisor', 'customer_support']));
  });

  it('keeps child access separate and refuses stale elevated assignments', () => {
    expect(availableWorkspaces('STUDENT', ['student', 'admin', 'tutor', 'parent'])).toEqual(['student']);
    expect(availableWorkspaces('TUTOR', ['superadmin', 'admin', 'student', 'parent'])).toEqual(['tutor', 'parent']);
    expect(availableWorkspaces('CUSTOMER_SUPPORT', ['supervisor', 'customer_support'])).toEqual(['customer_support', 'supervisor']);
    expect(workspaceHome('CUSTOMER_SUPPORT')).toBe('/admissions');
    expect(workspaceHome('SUPERVISOR')).toBe('/supervision');
    expect(workspaceHome('STAFF')).toBe('/account');
  });

  it('does not extend a verified session on workspace change', () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 60;
    const token = generateToken({ id: 'demo', email: 'person@example.invalid', role: 'TUTOR', tokenVersion: 8 },
      { expiresAt, mfaVerified: true });
    expect(verifyToken(token)).toMatchObject({ role: 'TUTOR', exp: expiresAt, mfaVerified: true, tokenVersion: 8 });
  });

  it('excludes household payment details when a view has no primary link', () => {
    const secondary = { isPrimary: false, family: { id: 'household', guardians: [],
      students: [{ id: 'one', enrollments: [{ status: 'WAITLIST', paymentStatus: 'PENDING',
        paymentRecords: [{ amountConfirmed: 40000 }], program: {} }] }] } };
    const view = buildParentDashboardViewModel([secondary]);
    expect(JSON.stringify(view)).not.toMatch(/paymentStatus|confirmedAmount|pendingPaymentCount|40000|lastPaymentConfirmedAt/);
  });

  it('uses the specific batch, with both calendar boundaries included', () => {
    const today = new Date('2026-12-14T19:00:00Z');
    const calendar = [{ batchNumber: 1, startDate: new Date('2026-12-14'), endDate: new Date('2026-12-14') }];
    expect(activeBatch(1, calendar, today)).toBe(true);
    expect(activeBatch(2, calendar, today)).toBe(false);
    expect(activeBatch(1, [{ ...calendar[0], endDate: null }], today)).toBe(false);
    expect(activeBatch(1, calendar, new Date('2026-12-15'))).toBe(false);
  });

  it('only presents participant meeting links', () => {
    expect(participantLink('https://meet.google.com/abc-defg-hij?authuser=1')).toBe('https://meet.google.com/abc-defg-hij');
    expect(participantLink('https://example.invalid/abc-defg-hij')).toBeNull();
    expect(participantLink(null)).toBeNull();
  });
});
