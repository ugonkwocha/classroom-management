'use client';

import { FaWhatsapp } from 'react-icons/fa';
import { PhoneInput } from '@/components/ui/PhoneInput';
import { formatPhoneNumberForDisplay } from '@/lib/constants/countries';
import { whatsappDestination, type GuardianContact, type WhatsAppDraft } from '@/lib/whatsapp';

export function WhatsAppFields({ value, onChange, contact, parent = false }: {
  value: WhatsAppDraft;
  onChange: (next: WhatsAppDraft) => void;
  contact: GuardianContact;
  parent?: boolean;
}) {
  const destination = whatsappDestination(value, contact);
  const optedIn = !!destination && destination === value.consentFor;
  const phone = contact.phone ? formatPhoneNumberForDisplay(contact.phone, contact.phoneCountryCode || 'NG') : '';
  const checkbox = 'mt-0.5 h-4 w-4 shrink-0 rounded accent-emerald-700';

  function changeNumber(change: Partial<WhatsAppDraft>) {
    const next = { ...value, ...change };
    if (whatsappDestination(next, contact) !== value.consentFor) next.consentFor = null;
    onChange(next);
  }

  return (
    <fieldset className="min-w-0 space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 text-sm text-slate-800">
      <legend className="sr-only">WhatsApp class updates</legend>
      <div>
        <div className="flex items-center gap-2 font-bold text-emerald-900">
          <FaWhatsapp aria-hidden="true" className="h-5 w-5" /> WhatsApp class updates
          <span className="text-xs font-medium text-slate-600">Optional</span>
        </div>
        <p className="mt-1.5 text-sm leading-5 text-slate-700">
          {parent
            ? 'A WhatsApp number helps us reach you quickly if your child’s class time changes or a lesson is cancelled.'
            : 'WhatsApp helps us reach guardians quickly if their child’s class time changes or a lesson is cancelled.'}
        </p>
      </div>
      <label className="flex cursor-pointer items-start gap-2.5 font-medium">
        <input type="checkbox" className={checkbox} checked={value.sameAsPhone}
          onChange={event => changeNumber({ sameAsPhone: event.target.checked, number: '', consentFor: null })} />
        <span>{parent ? 'Use my phone number for WhatsApp' : 'The guardian’s phone number is also their WhatsApp number'}
          {parent && phone && <span className="block text-xs font-normal text-slate-600">{phone}</span>}
        </span>
      </label>
      {!value.sameAsPhone && (
        <div>
          <PhoneInput
            label="WhatsApp number"
            value={value.number}
            countryCode={value.countryCode}
            onCountryCodeChange={countryCode => changeNumber({ countryCode })}
            onChange={number => changeNumber({ number })}
          />
          <p className="mt-1 text-xs text-slate-600">Enter a different number here or leave this field blank.</p>
        </div>
      )}
      {value.sameAsPhone && !destination && (
        <p className="text-xs font-semibold text-amber-800" role="alert">
          {parent ? 'Ask the academy to update your phone or enter a separate WhatsApp number.' : 'Enter a valid guardian phone number above.'}
        </p>
      )}
      <div className="border-t border-emerald-200 pt-3">
        <label className={`flex items-start gap-2.5 ${destination ? 'cursor-pointer' : 'text-slate-500'}`}>
          <input type="checkbox" className={checkbox} checked={optedIn} disabled={!destination}
            onChange={event => onChange({ ...value, consentFor: event.target.checked ? destination : null })} />
          <span>{parent
            ? 'I agree to receive WhatsApp reminders and time-sensitive updates from 9jacodekids Academy at this number about my child’s classes.'
            : 'The guardian has agreed to receive WhatsApp reminders and time-sensitive updates from 9jacodekids Academy at this number about their child’s classes.'}</span>
        </label>
        <p className="mt-2 text-xs leading-5 text-slate-600">
          {parent ? 'You can withdraw consent here at any time.' : 'Only select this with the guardian’s permission.'}
          {' '}Messages will start only after WhatsApp notifications launch.
        </p>
      </div>
    </fieldset>
  );
}
