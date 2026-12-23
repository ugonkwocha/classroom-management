import type { RoleSlug, UserRole } from '@/types';

export const operationalRoles: UserRole[] = ['CUSTOMER_SUPPORT', 'SUPERVISOR', 'TUTOR'];
export const roleLabels: Record<UserRole, string> = {
  SUPERADMIN: 'Super-admin', ADMIN: 'Admin', CUSTOMER_SUPPORT: 'Customer Support',
  SUPERVISOR: 'Supervisor', STAFF: 'Staff (review required)', PARENT: 'Parent', TUTOR: 'Tutor', STUDENT: 'Student',
};

export function roleLabel(role: string) {
  return roleLabels[role.toUpperCase() as UserRole] || role;
}

// Elevated access always comes from the account's current primary role.
// A child account cannot be converted into an adult workspace by an assignment.
export function availableWorkspaces(primary: UserRole, roles: RoleSlug[]): RoleSlug[] {
  const home = primary.toLowerCase() as RoleSlug;
  if (primary === 'STUDENT') return ['student'];
  return [home, ...roles.filter(r => r !== home && ['parent', 'tutor', 'customer_support', 'supervisor'].includes(r))];
}

export function workspaceHome(role?: string) {
  switch (role?.toUpperCase()) {
    case 'ADMIN':
    case 'SUPERADMIN': return '/?tab=dashboard';
    case 'CUSTOMER_SUPPORT': return '/admissions';
    case 'SUPERVISOR': return '/supervision';
    case 'PARENT': return '/parent';
    case 'TUTOR': return '/tutor';
    case 'STAFF':
    case 'STUDENT': return '/account';
    default: return '/login';
  }
}

export function maySendRecovery(actor: UserRole | undefined, target: UserRole) {
  if (actor === 'SUPERADMIN' && target === 'ADMIN') return true;
  return (actor === 'ADMIN' || actor === 'SUPERADMIN') && (operationalRoles.includes(target) || target === 'STAFF');
}
