import type { UserRole } from '@/types';
import { hasPermission, PERMISSIONS as P } from './permissions';

// These are views of one workspace. Trial links never confer access to a real
// invoice, payment operation or the administrator's academy-wide register.
export function admissionsView(role: UserRole, requested: string | null, trials: boolean, connected = false) {
  if (!hasPermission(role, P.MANAGE_ADMISSIONS)) return null;
  const admin = hasPermission(role, P.READ_ENROLLMENTS);
  if (trials && requested === 'registrations') return 'registrations';
  if (trials && requested === 'paid') return 'paid';
  if (trials && (role === 'SUPERADMIN' || connected) && (!requested || requested === 'zoho')) return 'zoho';
  if (requested === 'enrollments' || requested === 'waitlist') return requested;
  if (admin && requested === 'history' && hasPermission(role, P.READ_CONFIRMED_REGISTRATIONS)) return 'history';
  if (admin && requested === 'wordpress' && hasPermission(role, P.IMPORT_CONFIRMED_REGISTRATION)) return 'wordpress';
  if (admin && requested === 'returning' && hasPermission(role, P.CREATE_RETURNING_CUSTOMER_ENROLLMENT)) return 'returning';
  return 'families';
}

export function legacyAdmissionsLink(role: UserRole, tab: string | null) {
  if (tab === 'enrollments' && hasPermission(role, P.READ_ENROLLMENTS)) return '/admissions?view=enrollments';
  if (tab === 'confirmed-registrations' && hasPermission(role, P.READ_CONFIRMED_REGISTRATIONS)) return '/admissions?view=wordpress';
  return null;
}
