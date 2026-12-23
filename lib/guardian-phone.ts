import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { validatePhoneNumber } from './constants/countries';
import { parseContactNumber, phoneKey } from './phone-number';
import { normalizePhone } from './family-utils';

export function guardianPhoneError(phone: unknown, country: unknown = 'NG'): string {
  if (typeof phone !== 'string' || !phone.trim()) return 'Guardian phone number is required.';
  const code = country ?? 'NG';
  if (typeof code !== 'string') return 'Select the phone country.';
  const result = validatePhoneNumber(phone, code || 'NG');
  return result.valid ? '' : result.message;
}

export class GuardianPhoneError extends Error {}

export function requireGuardianPhone(guardian: { phone?: unknown; phoneCountryCode?: unknown }) {
  const error = guardianPhoneError(guardian?.phone, guardian?.phoneCountryCode);
  if (error) throw new GuardianPhoneError(error);
}

export function requirePrimaryGuardianPhone(guardians: {
  isPrimary: boolean; isActive: boolean; phone: string | null; phoneCountryCode: string | null;
}[]) {
  const primary = guardians.find(guardian => guardian.isPrimary && guardian.isActive);
  if (!primary || guardianPhoneError(primary.phone, primary.phoneCountryCode)) {
    throw new GuardianPhoneError('Add a valid primary guardian phone number in Families before enrolling.');
  }
}

// Historical keys contain the digits exactly as typed. Match them without a bulk rewrite.
export function phoneVariants(value?: string | null, country?: string | null): string[] {
  // The directory search box has no country picker. Respect an explicit international prefix.
  const region = !country && value?.trim().startsWith('+')
    ? parsePhoneNumberFromString(value, { extract: false })?.country
    : country;
  const parsed = parseContactNumber(value, region);
  const keys = new Set([normalizePhone(value)]);
  if (parsed) {
    keys.add(parsed.number.slice(1));
    keys.add(parsed.nationalNumber);
    keys.add(normalizePhone(parsed.formatNational()));
  }
  return [...keys].filter(Boolean);
}

export function guardianPhoneMatch(value?: string | null, country?: string | null) {
  const region = (country || 'NG').toUpperCase();
  return {
    phoneNormalized: { in: phoneVariants(value, region) },
    ...(region === 'NG'
      ? { OR: [{ phoneCountryCode: region }, { phoneCountryCode: null }] }
      : { phoneCountryCode: region }),
  };
}

// Suggest possible matches without changing persisted contacts or linking families.
export function importFamilyMatches<T extends {
  id: string; isArchived: boolean; guardians: { phone?: string | null; phoneCountryCode?: string | null }[];
}>(original: T[], families: T[], number: string, country: string): T[] {
  const key = phoneKey(number, country);
  if (!key) return original;
  const matches = new Map(original.map(family => [family.id, family]));
  for (const family of families) {
    if (!family.isArchived && family.guardians.some(guardian =>
      (guardian.phoneCountryCode || 'NG') === country && phoneKey(guardian.phone, country) === key
    )) matches.set(family.id, family);
  }
  return [...matches.values()];
}
