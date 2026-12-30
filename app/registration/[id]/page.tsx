import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import RegistrationPage from './RegistrationPage';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  if (!reviewEnabled()) notFound();
  const { id } = await params;
  return <RegistrationPage key={id} id={id} />;
}
