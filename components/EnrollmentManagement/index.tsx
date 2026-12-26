'use client';

import { useDirectoryFilter } from '@/components/academy/DirectoryState';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import type { IconType } from 'react-icons';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiChevronDown,
  FiCreditCard,
  FiFilter,
  FiLock,
  FiRefreshCw,
  FiSearch,
  FiSend,
  FiUnlock,
  FiUserCheck,
  FiUserPlus,
  FiUsers,
} from 'react-icons/fi';
import { useClasses, useCourses, usePrograms, useStudents, useTeachers } from '@/lib/hooks';
import { PlacementAction, PlacementTasks } from '@/components/admissions/GroupPlacement';
import { useAuth } from '@/lib/hooks/useAuth';
import { PERMISSIONS } from '@/lib/permissions';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import { getConfirmedEnrollmentAmount, isConfirmedPaidEnrollment } from '@/lib/dashboard-enrollment-metrics';
import { normalizePaymentStatus } from '@/lib/student-payment-status';
import type { Class, CourseHistory, Program, ProgramEnrollment, Student, User } from '@/types';

type EnrollmentStatus = ProgramEnrollment['status'];
type PaymentStatus = Exclude<NonNullable<ProgramEnrollment['paymentStatus']>, 'COMPLETED'>;
type AssignmentFilter = 'ALL' | 'UNASSIGNED' | 'ASSIGNED' | 'READY';
type ViewMode = 'ALL' | 'WAITLIST';

type EnrollmentRow = {
  enrollment: ProgramEnrollment;
  student: Student;
  program?: Program;
  classItem?: Class;
};

type WaitlistEnrollment = ProgramEnrollment & {
  student: Student;
  program: Program;
};

const enrollmentStatuses: EnrollmentStatus[] = ['WAITLIST', 'ASSIGNED', 'COMPLETED', 'DROPPED'];
const paymentStatuses: PaymentStatus[] = ['PENDING', 'CONFIRMED'];

const statusStyles: Record<EnrollmentStatus, string> = {
  WAITLIST: 'border-amber-100 bg-amber-50 text-amber-700',
  ASSIGNED: 'border-blue-100 bg-blue-50 text-blue-700',
  COMPLETED: 'border-emerald-100 bg-emerald-50 text-emerald-700',
  DROPPED: 'border-slate-200 bg-slate-100 text-slate-600',
};

const paymentStyles: Record<PaymentStatus, string> = {
  PENDING: 'border-amber-100 bg-amber-50 text-amber-700',
  CONFIRMED: 'border-blue-100 bg-blue-50 text-blue-700',
};

function formatLabel(value: string) {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatCurrency(amount?: number) {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

function formatDate(date?: string) {
  if (!date) return 'Not set';
  return new Date(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getStudentEnrollments(student: Student) {
  return student.programEnrollments || student.enrollments || [];
}

function deriveStudentPaymentStatus(enrollments: ProgramEnrollment[]): Student['paymentStatus'] {
  if (enrollments.some((enrollment) => normalizePaymentStatus(enrollment.paymentStatus) === 'CONFIRMED')) return 'CONFIRMED';
  return 'PENDING';
}

function buildCourseHistoryEntry(student: Student, classItem: Class, program?: Program): CourseHistory | null {
  const alreadyInProgress = (student.courseHistory || []).some(
    (history) =>
      history.courseId === classItem.courseId &&
      history.programId === classItem.programId &&
      history.completionStatus === 'IN_PROGRESS'
  );

  if (alreadyInProgress) return null;

  return {
    id: `pending-${Date.now()}`,
    courseId: classItem.courseId,
    courseName: classItem.name,
    programId: program?.id || classItem.programId,
    programName: program?.name || '',
    batch: classItem.batch,
    year: program?.year,
    completionStatus: 'IN_PROGRESS',
    startDate: new Date().toISOString(),
    dateAdded: new Date().toISOString(),
  };
}

function MetricCard({
  label,
  value,
  helper,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  helper: string;
  icon: IconType;
  tone: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-slate-500">{label}</p>
          <p className="mt-2 text-3xl font-bold text-slate-950">{value}</p>
          <p className="mt-2 text-sm text-slate-500">{helper}</p>
        </div>
        <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${tone}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

function Pill({ children, className }: { children: ReactNode; className: string }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full border px-3 py-1 text-xs font-bold ${className}`}>
      {children}
    </span>
  );
}

function formatResendMessage(data: any) {
  const parentsSent = data.parentsSent ?? data.emailsSent?.parents ?? 0;
  const studentsSent = data.studentsSent ?? data.emailsSent?.students ?? 0;
  const parentsFailed = data.parentsFailed ?? data.emailsFailed?.parents ?? 0;
  const studentsFailed = data.studentsFailed ?? data.emailsFailed?.students ?? 0;
  const sentParts = [
    parentsSent ? `${parentsSent} parent${parentsSent === 1 ? '' : 's'}` : '',
    studentsSent ? `${studentsSent} student${studentsSent === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  const failedCount = parentsFailed + studentsFailed;

  if (data.success) {
    return sentParts.length ? `Assignment email resent to ${sentParts.join(' and ')}.` : 'Assignment email resend completed.';
  }

  return `${data.error || data.notification?.error || 'Assignment email resend did not complete.'}${failedCount ? ` Failed recipients: ${failedCount}.` : ''}`;
}

function getClaimState(enrollment: ProgramEnrollment, currentUserId?: string | null) {
  const isPersistentAssignment = Boolean(enrollment.claimedById && !enrollment.claimExpiresAt);
  const expiresAt = enrollment.claimExpiresAt ? new Date(enrollment.claimExpiresAt).getTime() : 0;
  const isActive = Boolean(enrollment.claimedById && (isPersistentAssignment || (expiresAt && expiresAt > Date.now())));

  if (!enrollment.claimedById || !isActive) {
    return {
      state: enrollment.claimedById ? 'EXPIRED' : 'UNCLAIMED',
      label: enrollment.claimedById ? 'Expired claim' : 'Unclaimed',
      className: enrollment.claimedById ? 'border-slate-200 bg-slate-100 text-slate-600' : 'border-emerald-100 bg-emerald-50 text-emerald-700',
      isActive: false,
      isMine: false,
      isOther: false,
      isPersistentAssignment: false,
    };
  }

  const isMine = enrollment.claimedById === currentUserId;
  const claimantName = enrollment.claimedBy
    ? `${enrollment.claimedBy.firstName} ${enrollment.claimedBy.lastName}`.trim()
    : 'another user';

  return {
    state: isMine ? 'MINE' : 'OTHER',
    label: isPersistentAssignment
      ? isMine
        ? 'Assigned to you'
        : `Assigned to ${claimantName}`
      : isMine
        ? 'Claimed by you'
        : `Claimed by ${claimantName}`,
    className: isMine ? 'border-blue-100 bg-blue-50 text-blue-700' : 'border-amber-100 bg-amber-50 text-amber-700',
    isActive: true,
    isMine,
    isOther: !isMine,
    isPersistentAssignment,
  };
}

function getGuardianContact(student: Student) {
  const primaryGuardian = student.family?.guardians?.find((guardian) => guardian.isPrimary) || student.family?.guardians?.[0];

  return {
    email: primaryGuardian?.email || student.parentEmail || student.email || 'No email saved',
    phone: primaryGuardian?.phone || student.parentPhone || student.phone || '',
    name: primaryGuardian ? `${primaryGuardian.firstName} ${primaryGuardian.lastName}` : 'Guardian',
  };
}

function allocationFor(row: EnrollmentRow) {
  return row.enrollment.paymentRecords?.find(record => record.admissionPayment);
}

// Use the whole register, even when a filter hides another sibling. Do not
// group old payments by family, amount, name or registration date.
function PurchaseBreakdown({ row, rows }: { row: EnrollmentRow; rows: EnrollmentRow[] }) {
  const payment = allocationFor(row)?.admissionPayment;
  if (!payment) return null;
  const lines = rows.filter(item => allocationFor(item)?.admissionPayment.purchaseId === payment.purchaseId);
  const total = lines.reduce((sum, item) => sum + allocationFor(item).amountConfirmed, 0);
  const history = rows.filter(item => item.student.id === row.student.id && allocationFor(item) &&
    allocationFor(item).admissionPayment.purchaseId !== payment.purchaseId)
    .sort((a, b) => allocationFor(b).admissionPayment.confirmedAt.localeCompare(allocationFor(a).admissionPayment.confirmedAt));
  return <section aria-label="Purchase details" className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h4 className="break-all font-bold text-slate-950">Purchase · {payment.purchaseId}</h4>
      <span className="font-bold text-emerald-800">{formatCurrency(payment.amountConfirmed)} confirmed</span>
    </div>
    <p className="text-slate-600">One payment · {formatDate(payment.confirmedAt)}</p>
    {lines.map(item => <div key={item.enrollment.id} className="flex flex-wrap justify-between gap-1 border-t border-slate-100 pt-2">
      <span className="break-words">{item.student.firstName} {item.student.lastName} · Batch {item.enrollment.batchNumber}</span>
      <span className="font-medium">{formatLabel(item.enrollment.priceType || 'FULL_PRICE')} · {formatCurrency(allocationFor(item).amountConfirmed)}</span>
    </div>)}
    {total !== payment.amountConfirmed && <p className="text-amber-900">Review this purchase. The visible amounts differ from the payment.</p>}
    {history.length > 0 && <details>
      <summary className="cursor-pointer font-semibold text-blue-700">Other purchases for {row.student.firstName}</summary>
      {history.map(item => <p key={item.enrollment.id} className="mt-1 break-words text-slate-700">
        {allocationFor(item).admissionPayment.purchaseId} · {item.program?.name} · Batch {item.enrollment.batchNumber} · {formatCurrency(allocationFor(item).amountConfirmed)}
      </p>)}
    </details>}
  </section>;
}

export function EnrollmentManagement({ viewMode, unified = false }: { viewMode: ViewMode; unified?: boolean }) {
  const [tasks, setTasks] = useState<'review' | 'email' | null>(null);
  const router = useRouter();
  const { hasPermission, user } = useAuth();
  const { students, isLoaded: studentsLoaded, refreshStudents, updateStudent } = useStudents();
  const { classes, refreshClasses, isLoaded: classesLoaded } = useClasses();
  const { programs, isLoaded: programsLoaded } = usePrograms();
  const { courses } = useCourses();
  const { teachers } = useTeachers();
  const [search, setSearch] = useDirectoryFilter<string>('enrollments.search', '');
  const [programFilter, setProgramFilter] = useDirectoryFilter<string>('enrollments.programFilter', 'ALL');
  const [yearFilter, setYearFilter] = useDirectoryFilter<string>('enrollments.yearFilter', 'ALL');
  const [statusFilter, setStatusFilter] = useDirectoryFilter<'ALL' | EnrollmentStatus>('enrollments.statusFilter', 'ALL');
  const [paymentFilter, setPaymentFilter] = useDirectoryFilter<'ALL' | PaymentStatus>('enrollments.paymentFilter', 'ALL');
  const [assignmentFilter, setAssignmentFilter] = useDirectoryFilter<AssignmentFilter>('enrollments.assignmentFilter', 'ALL');
  const [showFilters, setShowFilters] = useState(false);
  const filterCount = [programFilter, yearFilter, paymentFilter, ...(viewMode === 'ALL' ? [statusFilter, assignmentFilter] : [])]
    .filter(value => value !== 'ALL').length;
  const [expanded, setExpanded] = useState<string | null>(null);
  const [waitlistEnrollments, setWaitlistEnrollments] = useState<WaitlistEnrollment[]>([]);
  const [waitlistLoading, setWaitlistLoading] = useState(false);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [selectedWaitlistIds, setSelectedWaitlistIds] = useState<string[]>([]);
  const [bulkAssigneeId, setBulkAssigneeId] = useState('');
  const [bulkSelectCount, setBulkSelectCount] = useState(10);
  const [bulkAssigning, setBulkAssigning] = useState(false);
  const [selectedClasses, setSelectedClasses] = useState<Record<string, string>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingMove, setPendingMove] = useState<{
    row: EnrollmentRow;
    currentClass?: Class;
    targetClass: Class;
  } | null>(null);

  const canUpdate = hasPermission(PERMISSIONS.UPDATE_ENROLLMENT);
  const canResendEmail = hasPermission(PERMISSIONS.RESEND_EMAIL);
  const canManageWaitlist = hasPermission(PERMISSIONS.MANAGE_WAITLIST);
  const canOverrideClaims = user?.role === 'ADMIN' || user?.role === 'SUPERADMIN';
  const canBulkAssignWaitlist = canOverrideClaims;
  const isLoaded = studentsLoaded && classesLoaded && programsLoaded;

  const rows = useMemo<EnrollmentRow[]>(() => {
    return students.flatMap((student) =>
      getStudentEnrollments(student).map((enrollment) => {
        const embeddedEnrollment = enrollment as ProgramEnrollment & { program?: Program; class?: Class | null };
        const program = embeddedEnrollment.program || programs.find((item) => item.id === enrollment.programId);
        const classItem = embeddedEnrollment.class || classes.find((item) => item.id === enrollment.classId);

        return {
          enrollment,
          student,
          program,
          classItem: classItem || undefined,
        };
      })
    );
  }, [classes, programs, students]);

  const years = useMemo(() => {
    return Array.from(new Set(programs.map((program) => program.year))).sort((a, b) => b - a);
  }, [programs]);

  const getAssignedCount = (classId: string, excludedEnrollmentId?: string) =>
    rows.filter(
      (row) =>
        row.enrollment.id !== excludedEnrollmentId &&
        row.enrollment.classId === classId &&
        row.enrollment.status === 'ASSIGNED'
    ).length;

  const getAvailableClasses = (row: EnrollmentRow) =>
    classes
      .filter(
        (classItem) =>
          !classItem.isArchived &&
          classItem.programId === row.enrollment.programId &&
          classItem.batch === row.enrollment.batchNumber
      )
      .sort((a, b) => a.name.localeCompare(b.name));

  const filteredRows = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    return rows.filter((row) => {
      const classItem = row.classItem;
      const program = row.program;
      const teacher = classItem?.teacherId ? teachers.find((item) => item.id === classItem.teacherId) : undefined;
      const course = classItem?.courseId ? courses.find((item) => item.id === classItem.courseId) : undefined;
      const guardian = getGuardianContact(row.student);
      const studentName = `${row.student.firstName} ${row.student.lastName}`.toLowerCase();
      const haystack = [
        studentName,
        allocationFor(row)?.admissionPayment.purchaseId,
        guardian.name,
        guardian.email,
        guardian.phone,
        row.student.email,
        row.student.parentEmail,
        row.student.parentPhone,
        program?.name,
        program?.season,
        classItem?.name,
        classItem?.slot,
        course?.name,
        teacher ? `${teacher.firstName} ${teacher.lastName}` : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      const paymentStatus = normalizePaymentStatus(row.enrollment.paymentStatus);
      const assigned = row.enrollment.status === 'ASSIGNED' && Boolean(row.enrollment.classId);
      const ready = !assigned && paymentStatus === 'CONFIRMED';

      return (
        (!normalizedSearch || haystack.includes(normalizedSearch)) &&
        (programFilter === 'ALL' || row.enrollment.programId === programFilter) &&
        (yearFilter === 'ALL' || String(program?.year) === yearFilter) &&
        (statusFilter === 'ALL' || row.enrollment.status === statusFilter) &&
        (paymentFilter === 'ALL' || paymentStatus === paymentFilter) &&
        (assignmentFilter === 'ALL' ||
          (assignmentFilter === 'ASSIGNED' && assigned) ||
          (assignmentFilter === 'UNASSIGNED' && !assigned) ||
          (assignmentFilter === 'READY' && ready))
      );
    });
  }, [assignmentFilter, courses, paymentFilter, programFilter, rows, search, statusFilter, teachers, yearFilter]);

  const metricRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          (programFilter === 'ALL' || row.enrollment.programId === programFilter) &&
          (yearFilter === 'ALL' || String(row.program?.year) === yearFilter)
      ),
    [programFilter, rows, yearFilter]
  );

  const confirmedPaidRows = useMemo(
    () => metricRows.filter((row) => isConfirmedPaidEnrollment(row.enrollment)),
    [metricRows]
  );

  const metrics = useMemo(() => {
    const confirmedPaidEnrollments = confirmedPaidRows.length;
    const uniquePayingStudents = new Set(confirmedPaidRows.map((row) => row.student.id)).size;
    const assignedSeats = confirmedPaidRows.filter(
      (row) => row.enrollment.status === 'ASSIGNED' && row.enrollment.classId
    ).length;
    const awaitingAssignment = confirmedPaidRows.filter(
      (row) => row.enrollment.status !== 'COMPLETED' && !row.enrollment.classId
    ).length;
    const completed = confirmedPaidRows.filter((row) => row.enrollment.status === 'COMPLETED').length;
    const droppedOrNotCompleted = metricRows.filter(
      (row) =>
        normalizePaymentStatus(row.enrollment.paymentStatus) === 'CONFIRMED' &&
        row.enrollment.status === 'DROPPED'
    ).length;
    const pendingPayment = metricRows.filter(
      (row) =>
        normalizePaymentStatus(row.enrollment.paymentStatus) === 'PENDING' &&
        row.enrollment.status !== 'DROPPED'
    ).length;
    const confirmedRevenue = confirmedPaidRows.reduce(
      (sum, row) => sum + getConfirmedEnrollmentAmount(row.enrollment),
      0
    );
    const occupiedSeats = metricRows.filter(
      (row) => row.enrollment.status === 'ASSIGNED' && row.enrollment.classId
    ).length;
    const activeCapacity = classes
      .filter((classItem) => {
        if (classItem.isArchived) return false;
        if (programFilter !== 'ALL' && classItem.programId !== programFilter) return false;
        if (yearFilter === 'ALL') return true;
        const program = classItem.program || programs.find((item) => item.id === classItem.programId);
        return String(program?.year) === yearFilter;
      })
      .reduce((sum, classItem) => sum + classItem.capacity, 0);
    const availableSeats = Math.max(activeCapacity - occupiedSeats, 0);

    return {
      confirmedPaidEnrollments,
      uniquePayingStudents,
      assignedSeats,
      awaitingAssignment,
      completed,
      droppedOrNotCompleted,
      pendingPayment,
      confirmedRevenue,
      availableSeats,
    };
  }, [classes, confirmedPaidRows, metricRows, programFilter, programs, yearFilter]);

  const batchSummaries = useMemo(() => {
    const summaries = new Map<
      string,
      {
        key: string;
        programName: string;
        year?: number;
        batchNumber: number;
        enrollments: number;
        studentIds: Set<string>;
        assigned: number;
        awaiting: number;
        completed: number;
        revenue: number;
      }
    >();

    for (const row of confirmedPaidRows) {
      const key = `${row.enrollment.programId}-${row.enrollment.batchNumber}`;
      const existing = summaries.get(key) || {
        key,
        programName: row.program?.name || 'Unknown program',
        year: row.program?.year,
        batchNumber: row.enrollment.batchNumber,
        enrollments: 0,
        studentIds: new Set<string>(),
        assigned: 0,
        awaiting: 0,
        completed: 0,
        revenue: 0,
      };

      existing.enrollments += 1;
      existing.studentIds.add(row.student.id);
      existing.revenue += getConfirmedEnrollmentAmount(row.enrollment);
      if (row.enrollment.status === 'COMPLETED') existing.completed += 1;
      else if (row.enrollment.status === 'ASSIGNED' && row.enrollment.classId) existing.assigned += 1;
      else if (!row.enrollment.classId) existing.awaiting += 1;
      summaries.set(key, existing);
    }

    return Array.from(summaries.values()).sort(
      (a, b) =>
        a.programName.localeCompare(b.programName) ||
        (a.year || 0) - (b.year || 0) ||
        a.batchNumber - b.batchNumber
    );
  }, [confirmedPaidRows]);

  const fetchWaitlistQueue = useCallback(async () => {
    setWaitlistLoading(true);
    setWaitlistError(null);

    try {
      const params = new URLSearchParams();
      if (programFilter !== 'ALL') params.set('programId', programFilter);
      if (yearFilter !== 'ALL') params.set('year', yearFilter);

      const response = await fetchWithAuth(`/api/enrollments/waitlist${params.toString() ? `?${params.toString()}` : ''}`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to load waitlist queue');
      }

      setWaitlistEnrollments(data.enrollments || []);
    } catch (error) {
      setWaitlistError(error instanceof Error ? error.message : 'Failed to load waitlist queue');
    } finally {
      setWaitlistLoading(false);
    }
  }, [programFilter, yearFilter]);

  useEffect(() => {
    if (viewMode !== 'WAITLIST') return;

    void fetchWaitlistQueue();
    const intervalId = window.setInterval(() => {
      void fetchWaitlistQueue();
    }, 15000);

    return () => window.clearInterval(intervalId);
  }, [fetchWaitlistQueue, viewMode]);

  useEffect(() => {
    if (viewMode !== 'WAITLIST' || !canBulkAssignWaitlist) return;

    const fetchUsers = async () => {
      try {
        const response = await fetchWithAuth('/api/users');
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || 'Failed to load staff users');
        }

        setUsers(Array.isArray(data) ? data.filter((item: User) => item.isActive) : []);
      } catch (error) {
        setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to load staff users' });
      }
    };

    void fetchUsers();
  }, [canBulkAssignWaitlist, viewMode]);

  const waitlistRows = useMemo<EnrollmentRow[]>(() => {
    const normalizedSearch = search.trim().toLowerCase();

    return waitlistEnrollments
      .filter((enrollment) => {
        const guardian = getGuardianContact(enrollment.student);
        const paymentStatus = normalizePaymentStatus(enrollment.paymentStatus);
        const haystack = [
          enrollment.student.firstName,
          enrollment.student.lastName,
          enrollment.student.email,
          enrollment.student.parentEmail,
          enrollment.student.parentPhone,
          guardian.name,
          guardian.email,
          guardian.phone,
          enrollment.program.name,
          enrollment.program.season,
          `batch ${enrollment.batchNumber}`,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        return (
          (!normalizedSearch || haystack.includes(normalizedSearch)) &&
          (paymentFilter === 'ALL' || paymentStatus === paymentFilter)
        );
      })
      .map((enrollment) => ({
        enrollment,
        student: {
          ...enrollment.student,
          programEnrollments: enrollment.student.programEnrollments || enrollment.student.enrollments || [enrollment],
        },
        program: enrollment.program,
        classItem: undefined,
      }));
  }, [paymentFilter, search, waitlistEnrollments]);

  const waitlistGroups = useMemo(() => {
    const groups = new Map<string, { key: string; title: string; program?: Program; batchNumber: number; rows: EnrollmentRow[] }>();

    for (const row of waitlistRows) {
      const key = `${row.enrollment.programId}-${row.enrollment.batchNumber}`;
      const title = `${row.program?.name || 'Unknown program'} ${row.program?.year || ''} · Batch ${row.enrollment.batchNumber}`;
      const existingGroup = groups.get(key);

      if (existingGroup) {
        existingGroup.rows.push(row);
      } else {
        groups.set(key, {
          key,
          title,
          program: row.program,
          batchNumber: row.enrollment.batchNumber,
          rows: [row],
        });
      }
    }

    return Array.from(groups.values());
  }, [waitlistRows]);

  useEffect(() => {
    const visibleIds = new Set(waitlistRows.map((row) => row.enrollment.id));
    setSelectedWaitlistIds((current) => current.filter((id) => visibleIds.has(id)));
  }, [waitlistRows]);

  const toggleWaitlistSelection = (enrollmentId: string) => {
    setSelectedWaitlistIds((current) =>
      current.includes(enrollmentId)
        ? current.filter((id) => id !== enrollmentId)
        : [...current, enrollmentId]
    );
  };

  const selectFirstVisibleWaitlistRows = () => {
    const count = Math.max(1, bulkSelectCount || 1);
    setSelectedWaitlistIds(waitlistRows.slice(0, count).map((row) => row.enrollment.id));
  };

  const clearWaitlistSelection = () => {
    setSelectedWaitlistIds([]);
  };

  const applyEnrollmentUpdate = async (
    row: EnrollmentRow,
    updates: Partial<ProgramEnrollment>,
    options: { updateStudentPayment?: boolean; courseHistoryEntry?: CourseHistory | null } = {}
  ) => {
    setUpdatingId(row.enrollment.id);
    setMessage(null);

    try {
      const currentEnrollments = getStudentEnrollments(row.student);
      const updatedEnrollments = currentEnrollments.map((enrollment) => {
        if (enrollment.id !== row.enrollment.id) return enrollment;
        const nextEnrollment: ProgramEnrollment = {
          ...enrollment,
          ...updates,
        };

        if (Object.prototype.hasOwnProperty.call(updates, 'classId') && !updates.classId) {
          delete nextEnrollment.classId;
        }

        return nextEnrollment;
      });

      await updateStudent(row.student.id, {
        programEnrollments: updatedEnrollments,
        ...(options.updateStudentPayment
          ? { paymentStatus: deriveStudentPaymentStatus(updatedEnrollments) }
          : {}),
        ...(options.courseHistoryEntry
          ? { courseHistory: [...(row.student.courseHistory || []), options.courseHistoryEntry] }
          : {}),
      });

      return updatedEnrollments.find((enrollment) => enrollment.id === row.enrollment.id);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unable to update enrollment';
      setMessage({ type: 'error', text: errorMessage });
      throw error;
    } finally {
      setUpdatingId(null);
    }
  };

  const claimEnrollment = async (row: EnrollmentRow, options: { quiet?: boolean } = {}) => {
    setClaimingId(row.enrollment.id);
    if (!options.quiet) setMessage(null);

    try {
      const response = await fetchWithAuth(`/api/enrollments/${row.enrollment.id}/claim`, {
        method: 'POST',
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to claim waitlist item');
      }

      await fetchWaitlistQueue();
      if (!options.quiet) {
        setMessage({ type: 'success', text: `${row.student.firstName} ${row.student.lastName} is now claimed by you for assignment.` });
      }
      return data.enrollment as ProgramEnrollment;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to claim waitlist item';
      setMessage({ type: 'error', text: errorMessage });
      throw error;
    } finally {
      setClaimingId(null);
    }
  };

  const releaseEnrollmentClaim = async (row: EnrollmentRow) => {
    setClaimingId(row.enrollment.id);
    setMessage(null);

    try {
      const response = await fetchWithAuth(`/api/enrollments/${row.enrollment.id}/claim`, {
        method: 'DELETE',
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to release waitlist claim');
      }

      await fetchWaitlistQueue();
      setMessage({ type: 'success', text: `Claim released for ${row.student.firstName} ${row.student.lastName}.` });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to release waitlist claim' });
    } finally {
      setClaimingId(null);
    }
  };

  const handleBulkAssignToStaff = async () => {
    if (!bulkAssigneeId) {
      setMessage({ type: 'error', text: 'Choose a staff member before assigning waitlist items.' });
      return;
    }

    if (selectedWaitlistIds.length === 0) {
      setMessage({ type: 'error', text: 'Select at least one waitlisted student.' });
      return;
    }

    setBulkAssigning(true);
    setMessage(null);

    try {
      const response = await fetchWithAuth('/api/enrollments/claims', {
        method: 'POST',
        body: JSON.stringify({
          enrollmentIds: selectedWaitlistIds,
          claimedById: bulkAssigneeId,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to assign waitlist items to staff');
      }

      await fetchWaitlistQueue();
      clearWaitlistSelection();
      const assigneeName = data.assignee ? `${data.assignee.firstName} ${data.assignee.lastName}` : 'selected staff';
      setMessage({
        type: 'success',
        text: `${data.assignedCount} waitlist item${data.assignedCount === 1 ? '' : 's'} assigned to ${assigneeName}.`,
      });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to assign waitlist items to staff' });
    } finally {
      setBulkAssigning(false);
    }
  };

  function refreshPlacement(text: string) {
    setMessage({ type: 'success', text });
    void refreshStudents();
    void refreshClasses();
    if (viewMode === 'WAITLIST') void fetchWaitlistQueue();
  }

  const ensureWaitlistClaimForAssignment = async (row: EnrollmentRow) => {
    if (row.enrollment.status !== 'WAITLIST') return;

    const claim = getClaimState(row.enrollment, user?.id);

    if (claim.isOther && !canOverrideClaims) {
      throw new Error(claim.label);
    }

    if (!claim.isMine) {
      await claimEnrollment(row, { quiet: true });
    }
  };

  const handlePaymentChange = async (row: EnrollmentRow, paymentStatus: PaymentStatus) => {
    try {
      await applyEnrollmentUpdate(row, { paymentStatus }, { updateStudentPayment: true });
      setMessage({ type: 'success', text: `Payment marked ${formatLabel(paymentStatus)} for ${row.student.firstName}.` });
    } catch {
      // Message is set in applyEnrollmentUpdate.
    }
  };

  const handleStatusChange = async (row: EnrollmentRow, status: EnrollmentStatus) => {
    if (status === 'ASSIGNED' && !row.enrollment.classId) {
      setMessage({ type: 'error', text: 'Choose a class in the assignment column to assign this enrollment.' });
      return;
    }

    try {
      await applyEnrollmentUpdate(row, {
        status,
        classId: status === 'ASSIGNED' ? row.enrollment.classId : undefined,
      });
      setMessage({ type: 'success', text: `Enrollment status updated to ${formatLabel(status)}.` });
    } catch {
      // Message is set in applyEnrollmentUpdate.
    }
  };

  const executeClassAssignment = async (row: EnrollmentRow, classItem: Class) => {
    try {
      await ensureWaitlistClaimForAssignment(row);
      const courseHistoryEntry = buildCourseHistoryEntry(row.student, classItem, row.program);
      await applyEnrollmentUpdate(
        row,
        {
          classId: classItem.id,
          status: 'ASSIGNED',
          batchNumber: classItem.batch,
        },
        { courseHistoryEntry }
      );

      setMessage({
        type: 'success',
        text: `${row.student.firstName} ${row.student.lastName} assigned to ${classItem.name}. Parent notification email is handled by the server.`,
      });
      if (viewMode === 'WAITLIST') {
        await fetchWaitlistQueue();
      }
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to assign student to class' });
    }
  };

  const handleAssignClass = async (row: EnrollmentRow) => {
    const classId = selectedClasses[row.enrollment.id] || row.enrollment.classId || '';
    const classItem = classes.find((item) => item.id === classId);
    const paymentStatus = normalizePaymentStatus(row.enrollment.paymentStatus);

    if (!classId || !classItem) {
      setMessage({ type: 'error', text: 'Select a class before assigning this enrollment.' });
      return;
    }

    if (paymentStatus !== 'CONFIRMED') {
      setMessage({ type: 'error', text: 'Confirm payment before assigning a student to a class.' });
      return;
    }

    if (row.enrollment.classId === classId) {
      setMessage({ type: 'error', text: 'This student is already assigned to that class.' });
      return;
    }

    if (getAssignedCount(classId, row.enrollment.id) >= classItem.capacity) {
      setMessage({ type: 'error', text: 'That class is already full. Choose another class.' });
      return;
    }

    const duplicateAssignment = getStudentEnrollments(row.student).some(
      (enrollment) =>
        enrollment.id !== row.enrollment.id &&
        enrollment.programId === row.enrollment.programId &&
        enrollment.batchNumber === row.enrollment.batchNumber &&
        enrollment.classId &&
        enrollment.status === 'ASSIGNED'
    );

    if (duplicateAssignment) {
      setMessage({ type: 'error', text: 'This student is already assigned to another class for this program and batch.' });
      return;
    }

    if (row.enrollment.classId && row.enrollment.classId !== classId) {
      setPendingMove({
        row,
        currentClass: row.classItem || classes.find((item) => item.id === row.enrollment.classId),
        targetClass: classItem,
      });
      return;
    }

    await executeClassAssignment(row, classItem);
  };

  const confirmMoveClass = async () => {
    if (!pendingMove) return;
    const { row, targetClass } = pendingMove;
    setPendingMove(null);
    await executeClassAssignment(row, targetClass);
  };

  const handleResendAssignmentEmail = async (row: EnrollmentRow) => {
    if (!row.enrollment.classId) {
      setMessage({ type: 'error', text: 'This enrollment does not have an assigned class.' });
      return;
    }

    if (unified && !window.confirm('Send the current assignment again to all eligible recipients? To retry only a failed address, use Transfer or check email.')) return;
    setResendingId(row.enrollment.id);
    setMessage(null);

    try {
      const response = await fetchWithAuth('/api/emails/send-enrollment', {
        method: 'POST',
        body: JSON.stringify({
          studentId: row.student.id,
          classId: row.enrollment.classId,
          enrollmentId: row.enrollment.id,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to resend assignment email');
      }

      setMessage({
        type: data.success ? 'success' : 'error',
        text: formatResendMessage(data),
      });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to resend assignment email' });
    } finally {
      setResendingId(null);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setProgramFilter('ALL');
    setYearFilter('ALL');
    setStatusFilter('ALL');
    setPaymentFilter('ALL');
    setAssignmentFilter('ALL');
  };

  if (!isLoaded) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="text-center">
          <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-b-2 border-blue-600" />
          <p className="text-sm text-slate-600">Loading enrollments...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {pendingMove && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 px-4 py-6">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl">
            <div className="border-b border-slate-100 p-6">
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
                  <FiAlertTriangle className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-950">Confirm class move</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">
                    You are about to move {pendingMove.row.student.firstName} {pendingMove.row.student.lastName} to a different class.
                    This will update their enrollment and send the class assignment email for the new class.
                  </p>
                </div>
              </div>
            </div>
            <div className="space-y-4 p-6">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Current class</p>
                <p className="mt-1 font-bold text-slate-950">{pendingMove.currentClass?.name || 'No class assigned'}</p>
              </div>
              <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-blue-500">New class</p>
                <p className="mt-1 font-bold text-slate-950">{pendingMove.targetClass.name}</p>
              </div>
            </div>
            <div className="flex flex-col-reverse gap-3 border-t border-slate-100 p-6 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setPendingMove(null)}
                className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmMoveClass}
                className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
              >
                Confirm move
              </button>
            </div>
          </div>
        </div>
      )}

      {message && (
        <div
          className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${
            message.type === 'success'
              ? 'border-emerald-100 bg-emerald-50 text-emerald-700'
              : 'border-rose-100 bg-rose-50 text-rose-700'
          }`}
        >
          {message.text}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 p-5">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-950">Enrollment register</h2>
              <p className="mt-1 text-sm text-slate-500">
                Use Manage to review a class. Find students awaiting placement on the waitlist.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 sm:min-w-72">
                <FiSearch className="h-5 w-5 shrink-0 text-slate-400" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label="Search enrollments"
                  placeholder="Student, class, guardian or purchase…"
                  className="w-full bg-transparent text-sm font-medium text-slate-900 outline-none placeholder:text-slate-400"
                />
              </div>
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
              >
                Reset
              </button>
            </div>
          </div>

          <div className="mt-4 inline-flex flex-wrap rounded-2xl border border-slate-200 bg-slate-50 p-1">
            <Link
              href="/admissions?view=enrollments" aria-current={viewMode === 'ALL' ? 'page' : undefined}
              className={`rounded-xl px-2 py-2 text-sm font-bold transition sm:px-4 ${
                viewMode === 'ALL'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              All enrollments
            </Link>
            <Link
              href="/admissions?view=waitlist" aria-current={viewMode === 'WAITLIST' ? 'page' : undefined}
              className={`rounded-xl px-2 py-2 text-sm font-bold transition sm:px-4 ${
                viewMode === 'WAITLIST'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              Waitlist
            </Link>
            {unified && (['review', 'email'] as const).map(key => <button type="button" key={key}
              aria-expanded={tasks === key} onClick={() => setTasks(tasks === key ? null : key)}
              className={'rounded-xl px-3 py-2 text-sm font-bold ' + (tasks === key ? 'bg-blue-100 text-blue-900' : 'text-slate-600 hover:bg-white')}>
              {key === 'review' ? 'Admin review' : 'Email issues'}
            </button>)}
          </div>

          <button type="button" className="ml-2 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-blue-700 md:hidden"
            onClick={() => setShowFilters(value => !value)} aria-controls="enrollment-filters" aria-expanded={showFilters}>
            <FiFilter aria-hidden /> Filters{filterCount > 0 && ' (' + filterCount + ')'}
          </button>
          {unified && tasks && <div className="mt-4"><PlacementTasks key={tasks} mode={tasks} onSave={refreshPlacement} /></div>}
          <div id="enrollment-filters" className={(showFilters ? 'grid ' : 'hidden ') + 'mt-4 gap-3 sm:grid-cols-2 md:grid ' + (viewMode === 'ALL' ? 'xl:grid-cols-5' : 'lg:grid-cols-3')}>
            <label className="min-w-0 text-xs font-bold uppercase tracking-wide text-slate-600">
              Program
              <select
                value={programFilter}
                onChange={(event) => setProgramFilter(event.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold normal-case text-slate-700 outline-none focus:border-blue-400"
              >
                <option value="ALL">All programs</option>
                {programs.map((program) => (
                  <option key={program.id} value={program.id}>
                    {program.name} {program.year}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-xs font-bold uppercase tracking-wide text-slate-600">
              Year
              <select
                value={yearFilter}
                onChange={(event) => setYearFilter(event.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold normal-case text-slate-700 outline-none focus:border-blue-400"
              >
                <option value="ALL">All years</option>
                {years.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </label>
            {viewMode === 'ALL' && <label className="min-w-0 text-xs font-bold uppercase tracking-wide text-slate-600">
              Status
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as 'ALL' | EnrollmentStatus)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold text-slate-700 outline-none focus:border-blue-400"
              >
                <option value="ALL">All statuses</option>
                {enrollmentStatuses.map((status) => (
                  <option key={status} value={status}>
                    {formatLabel(status)}
                  </option>
                ))}
              </select>
            </label>}
            <label className="min-w-0 text-xs font-bold uppercase tracking-wide text-slate-600">
              Payment
              <select
                value={paymentFilter}
                onChange={(event) => setPaymentFilter(event.target.value as 'ALL' | PaymentStatus)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold text-slate-700 outline-none focus:border-blue-400"
              >
                <option value="ALL">All payments</option>
                {paymentStatuses.map((status) => (
                  <option key={status} value={status}>
                    {formatLabel(status)}
                  </option>
                ))}
              </select>
            </label>
            {viewMode === 'ALL' && <label className="min-w-0 text-xs font-bold uppercase tracking-wide text-slate-600">
              Assignment
              <select
                value={assignmentFilter}
                onChange={(event) => setAssignmentFilter(event.target.value as AssignmentFilter)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold text-slate-700 outline-none focus:border-blue-400"
              >
                <option value="ALL">All assignments</option>
                <option value="READY">Ready to assign</option>
                <option value="UNASSIGNED">Unassigned</option>
                <option value="ASSIGNED">Assigned</option>
              </select>
            </label>}
          </div>
          <details className="mt-3">
            <summary className="cursor-pointer py-2 text-sm font-semibold text-blue-700">Program enrollment summary</summary>
            <p className="mb-3 text-sm text-slate-600">Totals follow the selected program and year only. Confirmed paid enrollments are the official end-of-program total.</p>
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
                <MetricCard label="Confirmed Paid Enrollments" value={metrics.confirmedPaidEnrollments} helper="Official student-batch total" icon={FiCreditCard} tone="bg-blue-50 text-blue-600" />
                <MetricCard label="Unique Paying Students" value={metrics.uniquePayingStudents} helper="Individual children" icon={FiUsers} tone="bg-indigo-50 text-indigo-600" />
                <MetricCard label="Assigned Seats" value={metrics.assignedSeats} helper="Paid seats placed in classes" icon={FiUserCheck} tone="bg-emerald-50 text-emerald-600" />
                <MetricCard label="Awaiting Assignment" value={metrics.awaitingAssignment} helper="Paid enrollments needing a class" icon={FiClock} tone="bg-amber-50 text-amber-600" />
                <MetricCard label="Available Seats" value={metrics.availableSeats} helper="Open active class capacity" icon={FiCheckCircle} tone="bg-sky-50 text-sky-600" />
              </div>

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="grid divide-y divide-slate-100 sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4">
                  <div className="p-5">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Confirmed Revenue</p>
                    <p className="mt-2 text-2xl font-bold text-slate-950">{formatCurrency(metrics.confirmedRevenue)}</p>
                    <p className="mt-1 text-xs text-slate-500">From confirmed, non-dropped enrollments</p>
                  </div>
                  <div className="p-5">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Completed</p>
                    <p className="mt-2 text-2xl font-bold text-emerald-700">{metrics.completed}</p>
                    <p className="mt-1 text-xs text-slate-500">Completed student-batch enrollments</p>
                  </div>
                  <div className="p-5">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Dropped / Not Completed</p>
                    <p className="mt-2 text-2xl font-bold text-slate-950">{metrics.droppedOrNotCompleted}</p>
                    <p className="mt-1 text-xs text-slate-500">Reported separately from paid enrollment totals</p>
                  </div>
                  <div className="p-5">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Pending Payment</p>
                    <p className={`mt-2 text-2xl font-bold ${metrics.pendingPayment > 0 ? 'text-amber-700' : 'text-slate-950'}`}>{metrics.pendingPayment}</p>
                    <p className="mt-1 text-xs text-slate-500">Requires payment confirmation</p>
                  </div>
                </div>
              </section>

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 p-5">
                  <h2 className="text-lg font-bold text-slate-950">Program and Batch Breakdown</h2>
                  <p className="mt-1 text-sm text-slate-500">Confirmed paid enrollments and revenue by batch.</p>
                </div>
                {batchSummaries.length > 0 ? (
                  <div className="divide-y divide-slate-100">
                    {batchSummaries.map((summary) => (
                      <div key={summary.key} className="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.5fr)_repeat(6,minmax(80px,1fr))] xl:items-center">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-950">{summary.programName} {summary.year || ''}</p>
                          <p className="mt-1 text-sm font-semibold text-blue-600">Batch {summary.batchNumber}</p>
                        </div>
                        <div><p className="text-xs font-bold uppercase text-slate-400">Enrollments</p><p className="mt-1 font-bold text-slate-950">{summary.enrollments}</p></div>
                        <div><p className="text-xs font-bold uppercase text-slate-400">Students</p><p className="mt-1 font-bold text-slate-950">{summary.studentIds.size}</p></div>
                        <div><p className="text-xs font-bold uppercase text-slate-400">Assigned</p><p className="mt-1 font-bold text-slate-950">{summary.assigned}</p></div>
                        <div><p className="text-xs font-bold uppercase text-slate-400">Awaiting</p><p className="mt-1 font-bold text-slate-950">{summary.awaiting}</p></div>
                        <div><p className="text-xs font-bold uppercase text-slate-400">Completed</p><p className="mt-1 font-bold text-slate-950">{summary.completed}</p></div>
                        <div><p className="text-xs font-bold uppercase text-slate-400">Revenue</p><p className="mt-1 font-bold text-slate-950">{formatCurrency(summary.revenue)}</p></div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-8 text-center text-sm font-medium text-slate-500">No confirmed paid enrollments for this program and year.</div>
                )}
              </section>
            </div>
          </details>
        </div>

        {viewMode === 'WAITLIST' ? (
          <div className="space-y-4 p-5">
            <div className="flex flex-col gap-3 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <FiLock className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="font-bold">Claim before assigning</p>
                  <p className="mt-1 text-blue-700">
                    Self-claims last 20 minutes. Admin-assigned staff work does not expire, and admins can override it.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => fetchWaitlistQueue()}
                disabled={waitlistLoading}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-2 text-sm font-bold text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <FiRefreshCw className={`h-4 w-4 ${waitlistLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {canBulkAssignWaitlist && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
                  <div>
                    <p className="text-sm font-bold text-slate-950">Assign waitlist work to staff</p>
                    <p className="mt-1 text-sm text-slate-500">
                      Select individual students or select the first visible rows, then assign them to a staff member.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-[140px_auto_auto] xl:min-w-[620px]">
                    <div>
                      <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-400">First rows</label>
                      <input
                        type="number"
                        min={1}
                        value={bulkSelectCount}
                        onChange={(event) => setBulkSelectCount(Number(event.target.value))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 outline-none focus:border-blue-400"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={selectFirstVisibleWaitlistRows}
                      disabled={waitlistRows.length === 0}
                      className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:self-end"
                    >
                      Select first {Math.max(1, bulkSelectCount || 1)}
                    </button>
                    <button
                      type="button"
                      onClick={clearWaitlistSelection}
                      disabled={selectedWaitlistIds.length === 0}
                      className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:self-end"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 lg:grid-cols-[1fr_auto]">
                  <select
                    value={bulkAssigneeId}
                    onChange={(event) => setBulkAssigneeId(event.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold text-slate-700 outline-none focus:border-blue-400"
                  >
                    <option value="">Choose staff member</option>
                    {users.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.firstName} {item.lastName} · {formatLabel(item.role)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleBulkAssignToStaff}
                    disabled={bulkAssigning || selectedWaitlistIds.length === 0 || !bulkAssigneeId}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                  >
                    <FiUserPlus className="h-4 w-4" />
                    {bulkAssigning ? 'Assigning...' : `Assign selected (${selectedWaitlistIds.length})`}
                  </button>
                </div>
              </div>
            )}

            {waitlistError && (
              <div className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
                {waitlistError}
              </div>
            )}

            {waitlistGroups.map((group) => {
              const groupClasses = classes
                .filter((classItem) => !classItem.isArchived && classItem.programId === group.program?.id && classItem.batch === group.batchNumber)
                .sort((a, b) => a.name.localeCompare(b.name));
              const openSeats = groupClasses.reduce((sum, classItem) => {
                return sum + Math.max(classItem.capacity - getAssignedCount(classItem.id), 0);
              }, 0);

              return (
                <div key={group.key} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50 p-5 lg:flex-row lg:items-center lg:justify-between">
                    <div>
                      <h3 className="text-lg font-bold text-slate-950">{group.title}</h3>
                      <p className="mt-1 text-sm text-slate-500">
                        {group.rows.length} waitlisted student{group.rows.length === 1 ? '' : 's'} · {openSeats} open seat{openSeats === 1 ? '' : 's'} across {groupClasses.length} class{groupClasses.length === 1 ? '' : 'es'}
                      </p>
                    </div>
                    <Pill className="border-indigo-100 bg-indigo-50 text-indigo-700">
                      {group.program?.season ? formatLabel(group.program.season) : 'Program'} {group.program?.year || ''}
                    </Pill>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {group.rows.map((row) => {
                      const guardian = getGuardianContact(row.student);
                      const paymentStatus = normalizePaymentStatus(row.enrollment.paymentStatus);
                      const claim = getClaimState(row.enrollment, user?.id);
                      const selectedClassId = selectedClasses[row.enrollment.id] || '';
                      const selectedClass = classes.find((classItem) => classItem.id === selectedClassId);
                      const classIsFull = selectedClass ? getAssignedCount(selectedClass.id, row.enrollment.id) >= selectedClass.capacity : false;
                      const canAssignClaim = !claim.isOther || canOverrideClaims;
                      const showRelease = (claim.isMine && !claim.isPersistentAssignment) || (claim.isActive && canOverrideClaims);
                      const isClaiming = claimingId === row.enrollment.id;
                      const isUpdating = updatingId === row.enrollment.id;

                      return (
                        <div key={row.enrollment.id} className="grid gap-4 p-5 xl:grid-cols-[1.35fr_1fr_1.45fr_auto] xl:items-center">
                          <div className="min-w-0">
                            <div className="flex items-start gap-3">
                              {canBulkAssignWaitlist && (
                                <input
                                  type="checkbox"
                                  checked={selectedWaitlistIds.includes(row.enrollment.id)}
                                  onChange={() => toggleWaitlistSelection(row.enrollment.id)}
                                  className="mt-3 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                  aria-label={`Select ${row.student.firstName} ${row.student.lastName}`}
                                />
                              )}
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                                <FiUsers className="h-5 w-5" />
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-slate-950">
                                  {row.student.firstName} {row.student.lastName}
                                </p>
                                <p className="mt-1 text-sm text-slate-500">{guardian.email}</p>
                                {guardian.phone && <p className="mt-1 text-xs font-semibold text-slate-400">{guardian.phone}</p>}
                                <p className="mt-1 text-xs font-semibold text-slate-400">Waitlisted {formatDate(row.enrollment.enrollmentDate)}</p>
                              </div>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Pill className={paymentStyles[paymentStatus]}>{formatLabel(paymentStatus)}</Pill>
                            <Pill className={claim.className}>{claim.label}</Pill>
                            {row.enrollment.claimExpiresAt && claim.isActive && (
                              <p className="flex items-center gap-1 text-xs font-semibold text-slate-400">
                                <FiClock className="h-3.5 w-3.5" />
                                Until {new Date(row.enrollment.claimExpiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                              </p>
                            )}
                            {claim.isPersistentAssignment && claim.isActive && (
                              <p className="flex items-center gap-1 text-xs font-semibold text-slate-400">
                                <FiUserCheck className="h-3.5 w-3.5" />
                                Admin-assigned work
                              </p>
                            )}
                          </div>

                          {unified ? <div className="space-y-2">
                            <PlacementAction id={row.enrollment.id} label="Review placement" onSave={refreshPlacement}
                              disabled={claim.isOther || isUpdating || !canUpdate} />
                            {paymentStatus !== 'CONFIRMED' && <p className="text-xs text-amber-900">Awaiting payment confirmation</p>}
                          </div> : (
                          <div className="space-y-2">
                            <div className="flex flex-col gap-2 sm:flex-row">
                              <select
                                value={selectedClassId}
                                disabled={!canUpdate || !canAssignClaim || isUpdating}
                                onChange={(event) =>
                                  setSelectedClasses((current) => ({
                                    ...current,
                                    [row.enrollment.id]: event.target.value,
                                  }))
                                }
                                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 outline-none focus:border-blue-400 disabled:bg-slate-50 disabled:text-slate-400"
                              >
                                <option value="">Select class</option>
                                {groupClasses.map((classItem) => {
                                  const count = getAssignedCount(classItem.id, row.enrollment.id);
                                  return (
                                    <option key={classItem.id} value={classItem.id}>
                                      {classItem.name} ({count}/{classItem.capacity})
                                    </option>
                                  );
                                })}
                              </select>
                              <button
                                type="button"
                                onClick={() => handleAssignClass(row)}
                                disabled={!canUpdate || isUpdating || paymentStatus !== 'CONFIRMED' || !selectedClassId || classIsFull || !canAssignClaim}
                                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                              >
                                <FiSend className="h-4 w-4" />
                                Assign
                              </button>
                            </div>
                            {selectedClass && (
                              <p className={`text-xs font-semibold ${classIsFull ? 'text-rose-600' : 'text-slate-500'}`}>
                                {getAssignedCount(selectedClass.id, row.enrollment.id)} of {selectedClass.capacity} seats filled
                              </p>
                            )}
                          </div>
                          )}

                          <div className="flex flex-wrap gap-2 xl:justify-end">
                            <button
                              type="button"
                              onClick={() => claimEnrollment(row)}
                              disabled={!canManageWaitlist || isClaiming || (claim.isActive && claim.isMine) || (claim.isOther && !canOverrideClaims)}
                              className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <FiLock className="h-4 w-4" />
                              {claim.isOther && canOverrideClaims
                                ? 'Override'
                                : claim.isMine && claim.isPersistentAssignment
                                  ? 'Assigned'
                                  : claim.isMine
                                    ? 'Claimed'
                                    : 'Claim'}
                            </button>
                            {showRelease && (
                              <button
                                type="button"
                                onClick={() => releaseEnrollmentClaim(row)}
                                disabled={!canManageWaitlist || isClaiming}
                                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <FiUnlock className="h-4 w-4" />
                                Release
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => router.push(`/?tab=students&id=${row.student.id}`)}
                              className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
                            >
                              View student
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {!waitlistLoading && waitlistGroups.length === 0 && (
              <div className="p-10 text-center">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-50 text-slate-400">
                  <FiCheckCircle className="h-6 w-6" />
                </div>
                <h3 className="text-lg font-bold text-slate-950">No waitlisted students found</h3>
                <p className="mt-2 text-sm text-slate-500">Try adjusting filters, or check All Enrollments for assigned and completed students.</p>
              </div>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredRows.map((row) => {
              const paymentStatus = normalizePaymentStatus(row.enrollment.paymentStatus);
              const currentClass = row.classItem;
              const open = expanded === row.enrollment.id;
              const panelId = 'enrollment-' + row.enrollment.id;
              // Only build class options and calculate capacity for the open record.
              const availableClasses = open ? getAvailableClasses(row) : [];
              const selectedClassId = selectedClasses[row.enrollment.id] ?? row.enrollment.classId ?? '';
              const selectedClass = open && classes.find(item => item.id === selectedClassId);
              const isUpdating = updatingId === row.enrollment.id;
              const isResending = resendingId === row.enrollment.id;
              const teacher = open && currentClass?.teacherId ? teachers.find(item => item.id === currentClass.teacherId) : undefined;
              const course = open && currentClass?.courseId ? courses.find(item => item.id === currentClass.courseId) : undefined;
              const classIsFull = selectedClass && getAssignedCount(selectedClass.id, row.enrollment.id) >= selectedClass.capacity;

              return (
                <article key={row.enrollment.id} className="text-sm [overflow-wrap:anywhere]">
                  <button type="button" aria-expanded={open} aria-controls={open ? panelId : undefined}
                    onClick={() => setExpanded(open ? null : row.enrollment.id)}
                    className="grid w-full items-center gap-3 px-5 py-4 text-left hover:bg-blue-50/60 focus-visible:outline-blue-600 md:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr_1.35fr_auto]">
                    <span>
                      <strong className="block text-base">{row.student.firstName} {row.student.lastName}</strong>
                      <span className="text-slate-600">{getGuardianContact(row.student).email}</span>
                    </span>
                    <span>
                      <strong className="block">{row.program?.name || 'Unknown program'}</strong>
                      <span className="text-slate-600">{row.program?.season && formatLabel(row.program.season)} {row.program?.year} · Batch {row.enrollment.batchNumber}</span>
                    </span>
                    <span className="flex flex-wrap gap-1">
                      <Pill className={paymentStyles[paymentStatus]}><span className="sr-only">Payment </span>{formatLabel(paymentStatus)}</Pill>
                      <Pill className={statusStyles[row.enrollment.status]}><span className="sr-only">Status </span>{formatLabel(row.enrollment.status)}</Pill>
                    </span>
                    <span className="font-medium text-slate-700">{currentClass?.name || 'No class assigned'}</span>
                    <span className="flex items-center gap-1 font-bold text-blue-700">{open ? 'Close' : 'Manage'} <FiChevronDown className={open ? 'rotate-180' : ''} /></span>
                  </button>
                  {open && <div id={panelId} className="grid gap-5 border-t border-slate-100 bg-slate-50 p-5 lg:grid-cols-[1fr_auto]">
                    <div className="min-w-0 space-y-3">
                      <PurchaseBreakdown row={row} rows={rows} />
                      <p className="text-slate-600">Enrolled {formatDate(row.enrollment.enrollmentDate)} · {formatCurrency(row.enrollment.priceAmount)} · {formatLabel(row.enrollment.priceType || 'FULL_PRICE')}</p>
                      <div className="space-y-3">
                        <div>
                          <p className="max-w-md font-bold text-slate-950">
                            {currentClass?.name || 'No class assigned'}
                          </p>
                          <p className="mt-1 text-sm text-slate-500">
                            {course?.name || currentClass?.schedule || 'Choose a class'}{teacher ? ` · ${teacher.firstName} ${teacher.lastName}` : ''}
                          </p>
                        </div>
                        {unified ? (['WAITLIST', 'ASSIGNED'].includes(row.enrollment.status) &&
                          <PlacementAction id={row.enrollment.id} disabled={getClaimState(row.enrollment, user?.id).isOther || isUpdating || !canUpdate}
                            label={row.enrollment.classId ? 'Transfer or check email' : 'Review placement'} onSave={refreshPlacement} />
                        ) : <>
                        <div className="flex max-w-lg flex-col gap-2 sm:flex-row">
                          <select
                            aria-label="Class assignment"
                            value={selectedClassId}
                            disabled={!canUpdate || isUpdating}
                            onChange={(event) =>
                              setSelectedClasses((current) => ({
                                ...current,
                                [row.enrollment.id]: event.target.value,
                              }))
                            }
                            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 outline-none focus:border-blue-400 disabled:bg-slate-50 disabled:text-slate-400"
                          >
                            <option value="">Select class</option>
                            {availableClasses.map((classItem) => {
                              const count = getAssignedCount(classItem.id, row.enrollment.id);
                              return (
                                <option key={classItem.id} value={classItem.id}>
                                  {classItem.name} ({count}/{classItem.capacity})
                                </option>
                              );
                            })}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleAssignClass(row)}
                            disabled={!canUpdate || isUpdating || !selectedClassId || classIsFull || paymentStatus !== 'CONFIRMED' || selectedClassId === row.enrollment.classId}
                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                          >
                            <FiSend className="h-4 w-4" />
                            {row.enrollment.classId ? 'Move' : 'Assign'}
                          </button>
                        </div>
                        {selectedClass && (
                          <p className={`text-xs font-semibold ${classIsFull ? 'text-rose-600' : 'text-slate-500'}`}>
                            {getAssignedCount(selectedClass.id, row.enrollment.id)} of {selectedClass.capacity} seats filled
                          </p>
                        )}
                        </>}
                      </div>
                      {canUpdate && <details>
                        <summary className="cursor-pointer py-2 font-semibold text-blue-700">Correct payment or enrollment status</summary>
                        <div className="flex flex-wrap gap-3 py-2">
                          <label className="space-y-2 text-sm font-semibold text-slate-700">Payment
                            <select
                              aria-label="Payment status"
                              value={paymentStatus}
                              disabled={!canUpdate || isUpdating || !!allocationFor(row)}
                              onChange={(event) => handlePaymentChange(row, event.target.value as PaymentStatus)}
                              className="block w-36 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:border-blue-400 disabled:bg-slate-50 disabled:text-slate-400"
                            >
                              {paymentStatuses.map((status) => (
                                <option key={status} value={status}>
                                  {formatLabel(status)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="space-y-2 text-sm font-semibold text-slate-700">Enrollment status
                            <select
                              aria-label="Enrollment status"
                              value={row.enrollment.status}
                              disabled={!canUpdate || isUpdating}
                              onChange={(event) => handleStatusChange(row, event.target.value as EnrollmentStatus)}
                              className="block w-36 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:border-blue-400 disabled:bg-slate-50 disabled:text-slate-400"
                            >
                              {enrollmentStatuses.map((status) => (
                                <option key={status} value={status}>
                                  {formatLabel(status)}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                      </details>}
                    </div>
                    <div className="flex flex-col gap-2">
                        {paymentStatus === 'PENDING' && (
                          <button
                            type="button"
                            onClick={() => handlePaymentChange(row, 'CONFIRMED')}
                            disabled={!canUpdate || isUpdating}
                            className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <FiCheckCircle className="h-4 w-4" />
                            Confirm payment
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => router.push(`/?tab=students&id=${row.student.id}`)}
                          className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
                        >
                          View student
                        </button>
                        {canResendEmail && row.enrollment.status === 'ASSIGNED' && row.enrollment.classId && (
                          <button
                            type="button"
                            onClick={() => handleResendAssignmentEmail(row)}
                            disabled={isResending}
                            className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <FiSend className="h-4 w-4" />
                            {isResending ? 'Resending...' : 'Resend assignment email'}
                          </button>
                        )}
                      </div>
                  </div>}
                </article>
              );
            })}
          </div>
        )}

        {viewMode === 'ALL' && filteredRows.length === 0 && (
          <div className="p-10 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-50 text-slate-400">
              <FiAlertTriangle className="h-6 w-6" />
            </div>
            <h3 className="text-lg font-bold text-slate-950">No enrollments found</h3>
            <p className="mt-2 text-sm text-slate-500">Try a different search or reset your filters.</p>
          </div>
        )}
      </section>
    </div>
  );
}
