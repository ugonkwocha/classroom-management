'use client';

import { roleLabel, operationalRoles } from '@/lib/workspaces';
import { User } from '@/types';
import { Badge } from '@/components/ui';
import { FiEdit3, FiKey, FiUser } from 'react-icons/fi';

interface UserListProps {
  users: User[];
  onEdit: (user: User) => void;
  onChangeAccess: (user: User, action: string) => void;
  onPasswordReset: (user: User) => void;
  canEdit?: boolean;
  canResetPassword?: (user: User) => boolean;
}

export function UserList({
  users,
  onEdit,
  onChangeAccess,
  onPasswordReset,
  canEdit = true,
  canResetPassword = () => false,
}: UserListProps) {
  if (users.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-6 py-14 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
          <FiUser className="h-6 w-6" />
        </div>
        <p className="text-base font-bold text-slate-950">No users found</p>
        <p className="mt-1 text-sm text-slate-500">Invite an admin, staff member, or tutor to the appropriate workspace.</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-400">
            <th className="px-5 py-4">User</th>
            <th className="px-5 py-4">Email</th>
            <th className="px-5 py-4">Role</th>
            <th className="px-5 py-4">Status</th>
            <th className="px-5 py-4 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {users.map((user) => (
            <tr key={user.id} className="transition hover:bg-slate-50">
              <td className="px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                    <FiUser className="h-5 w-5" />
                  </span>
                  <span className="font-bold text-slate-950">
                    {user.firstName} {user.lastName}
                  </span>
                </div>
              </td>
              <td className="px-5 py-4 font-medium text-slate-700">{user.email}</td>
              <td className="px-5 py-4">
                <Badge variant={user.role === 'SUPERADMIN' ? 'danger' : user.role === 'ADMIN' ? 'warning' : 'primary'}>
                  {(user.roleSlugs || [user.role]).map(roleLabel).join(' · ')}
                </Badge>
              </td>
              <td className="px-5 py-4">
                <Badge variant={user.isActive ? 'success' : 'danger'}>
                  {user.isActive ? 'Active' : 'Inactive'}
                </Badge>
              </td>
              <td className="px-5 py-4">
                <div className="flex justify-end gap-2">
                  {canEdit && !['TUTOR', 'PARENT', 'STUDENT'].includes(user.role) && (
                    <button
                      type="button"
                      onClick={() => onEdit(user)}
                      className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 transition hover:border-blue-200 hover:text-blue-600"
                      aria-label={`Edit ${user.firstName} ${user.lastName}`}
                    >
                      <FiEdit3 className="h-4 w-4" />
                    </button>
                  )}
                  {canResetPassword(user) && (
                    <button
                      type="button"
                      onClick={() => onPasswordReset(user)}
                      className="rounded-xl border border-blue-100 bg-blue-50 p-2 text-blue-600 transition hover:bg-blue-100"
                      title="Send password reset"
                      aria-label={`Send password reset to ${user.firstName} ${user.lastName}`}
                    >
                      <FiKey className="h-4 w-4" />
                    </button>
                  )}
                  {user.isActive && user.roleSlugs?.includes('customer_support') && (
                    <button className="rounded-lg border px-3 text-xs font-semibold text-blue-800"
                      onClick={() => onChangeAccess(user, user.paymentMatching ? 'revokeMatching' : 'grantMatching')}>
                      {user.paymentMatching ? 'Remove payment matching' : 'Grant payment matching'}
                    </button>
                  )}
                  {!user.isActive && canEdit && user.role === 'TUTOR' && (
                    <button className="rounded-lg border px-3 text-xs text-blue-700"
                      onClick={() => onChangeAccess(user, 'restore')}>Restore</button>
                  )}
                  {user.isActive && (operationalRoles.includes(user.role) || user.role === 'STAFF') && (
                    <button className="rounded-lg border px-3 text-xs text-rose-700"
                      onClick={() => onChangeAccess(user, 'suspend')}>Suspend</button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
