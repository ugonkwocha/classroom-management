'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/hooks/useAuth';
import { requestedTab, type Tab } from '@/lib/academy-navigation';
import { Dashboard } from '@/components/Dashboard';
import { StudentManagement } from '@/components/StudentManagement';
import { ClassManagement } from '@/components/ClassManagement';
import { CoursesManagement } from '@/components/CoursesManagement';
import { ProgramsManagement } from '@/components/ProgramsManagement';
import { ProgramLevelsManagement } from '@/components/ProgramLevelsManagement';
import { TeachersManagement } from '@/components/TeachersManagement';
import { UserManagement } from '@/components/UserManagement';
import { PricingPage } from '@/components/PricingManagement';
import { FamiliesManagement } from '@/components/FamiliesManagement';
import { EnrollmentManagement } from '@/components/EnrollmentManagement';
import { EmailLogsManagement } from '@/components/EmailLogsManagement';
import { EmailTemplatesManagement } from '@/components/EmailTemplatesManagement';
import { ConfirmedRegistrationsManagement } from '@/components/ConfirmedRegistrationsManagement';
import { CertificateSettingsManagement } from '@/components/CertificateSettingsManagement';
import { SecurityReminder } from '@/components/AccountNavigation';
import { MfaPolicySettings } from '@/components/MfaPolicySettings';

// The layout has already resolved permissions and redirected invalid bookmarks.
export default function Home() {
  const { user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const selectedStudentId = params.get('id');
  const activeTab = requestedTab(params);
  const handleTabChange = (tab: Tab) => router.push('/?tab=' + tab);

  return <>
    {activeTab === 'dashboard' && <SecurityReminder />}
    {activeTab === 'dashboard' && (
      <Dashboard
        onNavigate={handleTabChange}
        onSelectStudent={(studentId) => {
          router.push(`/?tab=students&id=${encodeURIComponent(studentId)}`);
        }}
      />
    )}
    {activeTab === 'students' && <StudentManagement selectedStudentId={selectedStudentId} />}
    {activeTab === 'families' && <FamiliesManagement />}
    {activeTab === 'confirmed-registrations' && (
      <ConfirmedRegistrationsManagement
        canEditPayments={user?.role === 'SUPERADMIN' || user?.role === 'ADMIN'}
        canManageOverrides={user?.role === 'SUPERADMIN' || user?.role === 'ADMIN'}
      />
    )}
    {activeTab === 'enrollments' && <EnrollmentManagement />}
    {activeTab === 'courses' && <CoursesManagement />}
    {activeTab === 'program-levels' && <ProgramLevelsManagement />}
    {activeTab === 'programs' && <ProgramsManagement />}
    {activeTab === 'classes' && <ClassManagement />}
    {activeTab === 'teachers' && <TeachersManagement />}
    {activeTab === 'pricing' && <PricingPage />}
    {activeTab === 'email-templates' && <EmailTemplatesManagement />}
    {activeTab === 'emails' && <EmailLogsManagement />}
    {activeTab === 'users' && <UserManagement />}
    {activeTab === 'settings' && user.role === 'SUPERADMIN' && <MfaPolicySettings />}
    {activeTab === 'settings' && <CertificateSettingsManagement />}
  </>;
}
