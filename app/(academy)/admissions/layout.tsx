import { connection } from 'next/server';
import { OperationalWorkspace } from '@/components/OperationalWorkspace';
import AdmissionsTabs from '@/components/admissions/AdmissionsTabs';
import { reviewEnabled } from '@/lib/admissions-review-environment';

export default async function AdmissionsLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return <OperationalWorkspace title="Admissions" access="CUSTOMER_SUPPORT">
    {reviewEnabled() ? <AdmissionsTabs>{children}</AdmissionsTabs> : children}
  </OperationalWorkspace>;
}
