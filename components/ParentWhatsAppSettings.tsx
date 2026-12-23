'use client';

import { useState, type FormEvent } from 'react';
import { FaWhatsapp } from 'react-icons/fa';
import { WhatsAppFields } from './WhatsAppFields';
import { whatsappDraft, whatsappPayload, type GuardianContact, type WhatsAppPreference } from '@/lib/whatsapp';

export type ParentNotificationContact = GuardianContact & {
  id: string;
  familyName: string;
  updatedAt: string;
  whatsapp: WhatsAppPreference | null;
};

export function ParentWhatsAppSettings({ contact, showFamily }: { contact: ParentNotificationContact; showFamily: boolean }) {
  const [saved, setSaved] = useState(contact);
  const [draft, setDraft] = useState(() => whatsappDraft(contact.whatsapp, contact.phoneCountryCode || 'NG'));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function toggle() {
    setError('');
    setNotice('');
    setDraft(whatsappDraft(saved.whatsapp, saved.phoneCountryCode || 'NG'));
    setOpen(!open);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const response = await fetch('/api/portal/parent/whatsapp', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guardianId: saved.id, updatedAt: saved.updatedAt, whatsapp: whatsappPayload(draft, saved) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to save your preferences.');
      setSaved({ ...saved, ...body });
      setNotice(body.whatsapp?.consentedAt ? 'Consent saved for when WhatsApp updates launch.' : 'Saved. You have not opted in to WhatsApp updates.');
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <FaWhatsapp className="h-6 w-6 shrink-0 text-emerald-700" aria-hidden="true" />
          <div>
            <h2 className="font-bold">WhatsApp class updates{showFamily ? ` · ${saved.familyName}` : ''}</h2>
            <p className="text-sm text-slate-600" role="status">{notice || (saved.whatsapp?.consentedAt
              ? 'Consent saved. Messaging has not launched yet.'
              : 'Choose where to receive class reminders and last-minute schedule changes.')}</p>
          </div>
        </div>
        <button disabled={busy} type="button" aria-expanded={open} onClick={toggle}
          className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-blue-800 hover:bg-blue-50">
          {open ? 'Cancel' : 'Manage WhatsApp'}
        </button>
      </div>
      {open && (
        <form onSubmit={save} className="mt-4 max-w-2xl space-y-3">
          <fieldset disabled={busy}>
            <WhatsAppFields parent value={draft} onChange={setDraft} contact={saved} />
          </fieldset>
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <button type="submit" disabled={busy} className="rounded-xl bg-blue-700 px-4 py-3 text-sm font-bold text-white disabled:opacity-60">
            {busy ? 'Saving…' : 'Save WhatsApp preferences'}
          </button>
        </form>
      )}
    </section>
  );
}
