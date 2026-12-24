'use client';

import { useState, useEffect, useRef, type ComponentType } from 'react';
import { FiAlertTriangle, FiBell, FiCheckCircle, FiClipboard, FiCreditCard, FiLink, FiMail, FiRefreshCw, FiUser, FiUserCheck, FiUsers, FiX } from 'react-icons/fi';
import { useAuth } from '@/lib/hooks/useAuth';
import { PERMISSIONS } from '@/lib/permissions';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import type { Tab } from '@/lib/academy-navigation';
import type { Class, ConfirmedRegistrationImport, EmailLog, Family, Student, UserInvitation } from '@/types';

type OperationalAlert = {
  id: string;
  title: string;
  detail: string;
  count: number;
  tab: Tab;
  priority: 'high' | 'medium' | 'low';
  icon: ComponentType<{ className?: string }>;
};

function buildOperationalAlerts({
  students,
  classes,
  families,
  invitations,
  emailLogs,
  confirmedImports,
  canReadUsers,
  canReadEmailLogs,
  canReadConfirmedRegistrations,
}: {
  students: Student[];
  classes: Class[];
  families: Family[];
  invitations: UserInvitation[];
  emailLogs: EmailLog[];
  confirmedImports: ConfirmedRegistrationImport[];
  canReadUsers: boolean;
  canReadEmailLogs: boolean;
  canReadConfirmedRegistrations: boolean;
}): OperationalAlert[] {
  const activeClasses = classes.filter((classItem) => !classItem.isArchived);
  const activeEnrollments = students.flatMap((student) =>
    (student.programEnrollments || student.enrollments || []).map((enrollment) => ({
      ...enrollment,
      studentName: `${student.firstName} ${student.lastName}`.trim(),
    }))
  );

  const assignmentCount = activeEnrollments.filter(
    (enrollment) => enrollment.status !== 'COMPLETED' && enrollment.status !== 'DROPPED' && !enrollment.classId
  ).length;

  const pendingPaymentCount = activeEnrollments.filter(
    (enrollment) => enrollment.status !== 'DROPPED' && enrollment.paymentStatus === 'PENDING'
  ).length;

  const classEnrollmentCount = (classId: string) =>
    activeEnrollments.filter((enrollment) => enrollment.classId === classId && enrollment.status === 'ASSIGNED').length;

  const closeToFullCount = activeClasses.filter((classItem) => {
    const filled = classEnrollmentCount(classItem.id);
    const remaining = classItem.capacity - filled;
    return classItem.capacity > 0 && remaining > 0 && remaining <= 2;
  }).length;

  const missingMeetLinkCount = activeClasses.filter((classItem) => !classItem.meetLink).length;
  const missingTutorCount = activeClasses.filter((classItem) => !classItem.teacherId).length;
  const needsReviewCount = families.filter((family) =>
    family.guardians?.some((guardian) => guardian.needsReview)
  ).length;

  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recentRegistrationCount = students.filter((student) => {
    const createdAt = student.createdAt ? new Date(student.createdAt).getTime() : 0;
    return createdAt >= sevenDaysAgo;
  }).length;

  const alerts: OperationalAlert[] = [
    {
      id: 'students-needing-assignment',
      title: 'Students needing assignment',
      detail: `${assignmentCount} enrollment${assignmentCount === 1 ? '' : 's'} waiting for a class`,
      count: assignmentCount,
      tab: 'enrollments',
      priority: 'high',
      icon: FiClipboard,
    },
    {
      id: 'pending-payments',
      title: 'Pending payments',
      detail: `${pendingPaymentCount} enrollment${pendingPaymentCount === 1 ? '' : 's'} still pending payment`,
      count: pendingPaymentCount,
      tab: 'enrollments',
      priority: 'high',
      icon: FiCreditCard,
    },
    {
      id: 'missing-meet-links',
      title: 'Classes missing Meet links',
      detail: `${missingMeetLinkCount} active class${missingMeetLinkCount === 1 ? '' : 'es'} need meeting links`,
      count: missingMeetLinkCount,
      tab: 'classes',
      priority: 'medium',
      icon: FiLink,
    },
    {
      id: 'missing-tutors',
      title: 'Classes without tutors',
      detail: `${missingTutorCount} active class${missingTutorCount === 1 ? '' : 'es'} need tutor assignment`,
      count: missingTutorCount,
      tab: 'classes',
      priority: 'medium',
      icon: FiUserCheck,
    },
    {
      id: 'classes-close-to-full',
      title: 'Classes close to full',
      detail: `${closeToFullCount} class${closeToFullCount === 1 ? ' has' : 'es have'} two or fewer seats left`,
      count: closeToFullCount,
      tab: 'classes',
      priority: 'medium',
      icon: FiAlertTriangle,
    },
    {
      id: 'families-needing-review',
      title: 'Family records need review',
      detail: `${needsReviewCount} famil${needsReviewCount === 1 ? 'y has' : 'ies have'} guardian details to review`,
      count: needsReviewCount,
      tab: 'families',
      priority: 'low',
      icon: FiUsers,
    },
    {
      id: 'recent-registrations',
      title: 'Recent registrations',
      detail: `${recentRegistrationCount} student${recentRegistrationCount === 1 ? '' : 's'} added in the last 7 days`,
      count: recentRegistrationCount,
      tab: 'students',
      priority: 'low',
      icon: FiUser,
    },
  ];

  if (canReadUsers) {
    const pendingInviteCount = invitations.filter((invitation) => invitation.status === 'PENDING').length;
    alerts.push({
      id: 'pending-invitations',
      title: 'Pending invitations',
      detail: `${pendingInviteCount} team invite${pendingInviteCount === 1 ? '' : 's'} not accepted yet`,
      count: pendingInviteCount,
      tab: 'users',
      priority: 'low',
      icon: FiMail,
    });
  }

  if (canReadEmailLogs) {
    const failedEmailCount = emailLogs.filter((log) => log.status === 'FAILED' || log.status === 'BOUNCED').length;
    alerts.unshift({
      id: 'failed-emails',
      title: 'Failed emails',
      detail: `${failedEmailCount} email${failedEmailCount === 1 ? '' : 's'} need review or resend`,
      count: failedEmailCount,
      tab: 'emails',
      priority: 'high',
      icon: FiMail,
    });
  }

  if (canReadConfirmedRegistrations) {
    const failedCrmImportCount = confirmedImports.filter((item) => item.crmSyncStatus === 'FAILED').length;
    alerts.unshift({
      id: 'failed-crm-sync',
      title: 'FluentCRM sync failures',
      detail: `${failedCrmImportCount} paid import${failedCrmImportCount === 1 ? '' : 's'} need CRM sync retry`,
      count: failedCrmImportCount,
      tab: 'confirmed-registrations',
      priority: 'high',
      icon: FiRefreshCw,
    });
  }

  const priorityRank = { high: 0, medium: 1, low: 2 };
  return alerts
    .filter((alert) => alert.count > 0)
    .sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority] || b.count - a.count);
}

function OperationalAlertsBell({
  alerts,
  isLoading,
  onNavigate,
}: {
  alerts: OperationalAlert[];
  isLoading: boolean;
  onNavigate: (tab: Tab) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const totalCount = alerts.reduce((sum, alert) => sum + alert.count, 0);
  const visibleAlerts = alerts.slice(0, 5);

  const priorityStyles: Record<OperationalAlert['priority'], string> = {
    high: 'bg-rose-50 text-rose-600',
    medium: 'bg-amber-50 text-amber-600',
    low: 'bg-blue-50 text-blue-600',
  };

  const handleNavigate = (tab: Tab) => {
    setIsOpen(false);
    onNavigate(tab);
  };

  return (
    <div className="relative" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setIsOpen(false);
    }} onKeyDown={event => { if (event.key === 'Escape') setIsOpen(false); }}>
      <button
        type="button"
        onClick={() => setIsOpen((value) => !value)}
        className="relative rounded-xl border border-slate-200 bg-white p-3 text-slate-700 shadow-sm transition hover:border-blue-200 hover:text-blue-600"
        aria-label="Notifications"
        aria-expanded={isOpen}
      >
        <FiBell className="h-5 w-5" />
        {totalCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold text-white">
            {totalCount > 99 ? '99+' : totalCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="fixed right-3 top-[4.5rem] z-50 max-h-[75dvh] w-[min(92vw,26rem)] overflow-y-auto sm:absolute sm:right-0 sm:top-14 rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-950/15">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <p className="text-sm font-bold text-slate-950">Operational alerts</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {totalCount > 0 ? `${totalCount} item${totalCount === 1 ? '' : 's'} need attention` : 'Everything looks clear'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-50 hover:text-slate-700"
              aria-label="Close notifications"
            >
              <FiX className="h-4 w-4" />
            </button>
          </div>

          <div className="max-h-[24rem] overflow-y-auto p-2">
            {isLoading ? (
              <div className="px-4 py-8 text-center text-sm font-medium text-slate-500">
                Checking academy operations...
              </div>
            ) : visibleAlerts.length > 0 ? (
              <div className="space-y-1">
                {visibleAlerts.map((alert) => {
                  const Icon = alert.icon;

                  return (
                    <button
                      key={alert.id}
                      type="button"
                      onClick={() => handleNavigate(alert.tab)}
                      className="flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left transition hover:bg-slate-50"
                    >
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${priorityStyles[alert.priority]}`}>
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-slate-950">{alert.title}</span>
                        <span className="mt-1 block text-xs leading-5 text-slate-500">{alert.detail}</span>
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">
                        {alert.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-4 py-8 text-center">
                <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                  <FiCheckCircle className="h-5 w-5" />
                </div>
                <p className="text-sm font-bold text-slate-950">No active alerts</p>
                <p className="mt-1 text-xs leading-5 text-slate-500">Payments, classes, assignments, and invites look clear.</p>
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 p-3">
            <button
              type="button"
              onClick={() => handleNavigate('dashboard')}
              className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700"
            >
              View dashboard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function OperationalAlerts({ onNavigate }: { onNavigate: (tab: Tab) => void }) {
  const { hasPermission } = useAuth();
  const [alerts, setAlerts] = useState<OperationalAlert[]>([]);
  const [areAlertsLoading, setAreAlertsLoading] = useState(false);
  const hasLoadedAlertsRef = useRef(false);
  const canReadUsers = hasPermission(PERMISSIONS.READ_USERS);
  const canReadEmailLogs = hasPermission(PERMISSIONS.READ_EMAIL_LOGS);
  const canReadConfirmedRegistrations = hasPermission(PERMISSIONS.READ_CONFIRMED_REGISTRATIONS);

  useEffect(() => {
    const controller = new AbortController();
    const get = (url: string) => fetchWithAuth(url, { signal: controller.signal });
    let pending = false;

    const loadAlerts = async () => {
      if (pending) return;
      pending = true;
      if (!hasLoadedAlertsRef.current) {
        setAreAlertsLoading(true);
      }

      try {
        const [
          studentsResponse,
          classesResponse,
          familiesResponse,
          invitationsResponse,
          emailLogsResponse,
          confirmedRegistrationsResponse,
        ] = await Promise.all([
          get('/api/students'),
          get('/api/classes?archived=false'),
          get('/api/families'),
          canReadUsers ? get('/api/users/invitations') : Promise.resolve(null),
          canReadEmailLogs ? get('/api/email-logs?take=200') : Promise.resolve(null),
          canReadConfirmedRegistrations ? get('/api/confirmed-registrations') : Promise.resolve(null),
        ]);

        const failedCoreRequest = !studentsResponse.ok || !classesResponse.ok || !familiesResponse.ok;
        const failedInviteRequest = canReadUsers && (!invitationsResponse || !invitationsResponse.ok);
        const failedEmailLogsRequest = canReadEmailLogs && (!emailLogsResponse || !emailLogsResponse.ok);
        const failedConfirmedRegistrationsRequest = canReadConfirmedRegistrations && (!confirmedRegistrationsResponse || !confirmedRegistrationsResponse.ok);

        if (failedCoreRequest || failedInviteRequest || failedEmailLogsRequest || failedConfirmedRegistrationsRequest) {
          throw new Error('Failed to load operational alerts');
        }

        const [students, classes, families] = await Promise.all([
          studentsResponse.json() as Promise<Student[]>,
          classesResponse.json() as Promise<Class[]>,
          familiesResponse.json() as Promise<Family[]>,
        ]);

        const invitations =
          canReadUsers && invitationsResponse
            ? ((await invitationsResponse.json()) as UserInvitation[])
            : [];
        const emailLogData =
          canReadEmailLogs && emailLogsResponse
            ? ((await emailLogsResponse.json()) as { logs?: EmailLog[] })
            : { logs: [] };
        const confirmedImports =
          canReadConfirmedRegistrations && confirmedRegistrationsResponse
            ? ((await confirmedRegistrationsResponse.json()) as ConfirmedRegistrationImport[])
            : [];

        if (controller.signal.aborted) return;

        setAlerts(buildOperationalAlerts({
          students,
          classes,
          families,
          invitations,
          emailLogs: emailLogData.logs || [],
          confirmedImports,
          canReadUsers,
          canReadEmailLogs,
          canReadConfirmedRegistrations,
        }));
        hasLoadedAlertsRef.current = true;
      } catch (error) {
        if (controller.signal.aborted) return;
        console.warn('Failed to load operational alerts:', error);
        setAlerts([]);
      } finally {
        pending = false;
        if (!controller.signal.aborted) {
          setAreAlertsLoading(false);
        }
      }
    };

    loadAlerts();
    const intervalId = window.setInterval(loadAlerts, 60 * 1000);

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
    };
  }, [canReadConfirmedRegistrations, canReadEmailLogs, canReadUsers]);

  return <OperationalAlertsBell alerts={alerts} isLoading={areAlertsLoading} onNavigate={onNavigate} />;
}
