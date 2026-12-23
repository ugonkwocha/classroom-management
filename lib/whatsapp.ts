import { parseContactNumber } from './phone-number';
import { getCountry } from './constants/countries';
import { GuardianPhoneError } from './guardian-phone';

export const WHATSAPP_CONSENT_VERSION = 'class-updates-v1';

export type GuardianContact = { phone?: string | null; phoneCountryCode?: string | null };
export type WhatsAppPreference = {
  sameAsPhone: boolean;
  number: string | null;
  countryCode: string | null;
  consentedAt: string | Date | null;
};

export type WhatsAppDraft = {
  sameAsPhone: boolean;
  number: string;
  countryCode: string;
  // Consent belongs to the specific destination shown when the box was checked.
  consentFor: string | null;
};

export const whatsappSelect = {
  sameAsPhone: true, number: true, countryCode: true, consentedAt: true,
} as const;

export function whatsappDraft(saved?: WhatsAppPreference | null, defaultCountry = 'NG'): WhatsAppDraft {
  return {
    sameAsPhone: saved?.sameAsPhone ?? false,
    number: saved && !saved.sameAsPhone ? saved.number || '' : '',
    countryCode: saved?.countryCode || defaultCountry,
    consentFor: saved?.consentedAt ? saved.number : null,
  };
}

export function whatsappDestination(draft: WhatsAppDraft, contact: GuardianContact) {
  const country = draft.sameAsPhone ? contact.phoneCountryCode || 'NG' : draft.countryCode;
  const phone = draft.sameAsPhone ? contact.phone : draft.number;
  if (!getCountry(country)) return null;
  return parseContactNumber(phone, country)?.number || null;
}

export function whatsappError(draft: WhatsAppDraft, contact: GuardianContact) {
  if (draft.sameAsPhone && !whatsappDestination(draft, contact)) return 'Enter a valid guardian phone number first.';
  if (!draft.sameAsPhone && draft.number.trim() && !whatsappDestination(draft, contact)) {
    return 'Enter a valid WhatsApp number or leave the optional field blank.';
  }
  return '';
}

// Never carry a checked consent box forward when a different phone is selected.
export function whatsappPayload(draft: WhatsAppDraft, contact: GuardianContact): WhatsAppDraft {
  const destination = whatsappDestination(draft, contact);
  return {
    ...draft,
    number: draft.sameAsPhone ? '' : draft.number.trim(),
    consentFor: destination === draft.consentFor ? destination : null,
  };
}

export function whatsappChange(
  input: unknown,
  contact: GuardianContact,
  saved: WhatsAppPreference | null | undefined,
  recordedById: string,
  source: 'PARENT' | 'STAFF'
) {
  // Older clients can still change the primary phone. A linked WhatsApp number
  // follows it, but the guardian must opt in again at the new destination.
  if (input === undefined) {
    if (!saved?.sameAsPhone) return null;
    input = whatsappPayload(whatsappDraft(saved), contact);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new GuardianPhoneError('Invalid WhatsApp settings.');
  const draft = input as WhatsAppDraft;
  if (Object.keys(draft).some(key => !['sameAsPhone', 'number', 'countryCode', 'consentFor'].includes(key)) ||
    typeof draft.sameAsPhone !== 'boolean' || typeof draft.number !== 'string' ||
    typeof draft.countryCode !== 'string' || !(draft.consentFor === null || typeof draft.consentFor === 'string') ||
    (draft.sameAsPhone && draft.number.trim())) {
    throw new GuardianPhoneError('Invalid WhatsApp settings.');
  }
  const issue = whatsappError(draft, contact);
  if (issue) throw new GuardianPhoneError(issue);
  const number = whatsappDestination(draft, contact);
  const countryCode = number ? (draft.sameAsPhone ? contact.phoneCountryCode || 'NG' : draft.countryCode).toUpperCase() : null;
  if (draft.consentFor !== null && (!number || draft.consentFor !== number)) {
    throw new GuardianPhoneError('Confirm consent for the selected WhatsApp number.');
  }
  const optedIn = !!draft.consentFor;
  if (!saved && !number) return null;
  if (saved && saved.sameAsPhone === draft.sameAsPhone && saved.number === number &&
    saved.countryCode === countryCode && !!saved.consentedAt === optedIn) return null;
  if (!recordedById) throw new GuardianPhoneError('Sign in to record WhatsApp settings.');
  const now = new Date();
  return {
    sameAsPhone: draft.sameAsPhone, number, countryCode,
    consentedAt: optedIn ? (saved?.number === number && saved.consentedAt ? new Date(saved.consentedAt) : now) : null,
    recordedAt: now, recordedById, source, consentVersion: WHATSAPP_CONSENT_VERSION,
  };
}
