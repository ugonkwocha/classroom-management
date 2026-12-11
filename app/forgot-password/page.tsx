'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui';

export default function ForgotPasswordPage() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = new FormData(event.currentTarget).get('email');
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/password-reset/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!response.ok) {
        setError((await response.json()).error || 'Please try again later.');
        return;
      }
      setSent(true);
    } catch {
      setError('Could not request a reset. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <section className="w-full max-w-md space-y-6 rounded-3xl border border-slate-200 bg-white p-8 shadow-xl">
        <Image src="/brand/9jacodekids-main-logo.png" alt="9jacodekids" width={250} height={61} className="mx-auto h-auto max-w-full" />
        <h1 className="text-center text-2xl font-bold text-slate-950">{sent ? 'Check your email' : 'Reset your password'}</h1>
        {sent ? (
          <p role="status" className="text-sm leading-6 text-slate-600">
            If an active account matches that address, you’ll receive a reset link. It expires in 15 minutes.
            Check your spam folder or contact your academy administrator if it doesn’t arrive.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-5">
            <label className="block text-sm font-bold text-slate-700">
              Account email
              <input type="email" name="email" autoComplete="email" required maxLength={254}
                className="mt-2 h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 font-normal focus:outline-blue-600" />
            </label>
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
            <Button type="submit" disabled={busy} className="w-full">{busy ? 'Requesting…' : 'Send reset link'}</Button>
          </form>
        )}
        <Link href="/login" className="block text-center text-sm font-bold text-blue-600 hover:underline">Back to sign in</Link>
      </section>
    </main>
  );
}
