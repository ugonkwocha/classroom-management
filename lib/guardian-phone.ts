import { validatePhoneNumber } from './constants/countries';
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

// Suggest possible matches without changing persisted contacts or linking families.
function phoneKey(phone: string | null | undefined, country: string) {
  const digits = normalizePhone(phone);
  return country === 'NG' ? digits.replace(/^234(?=\d{10}$)/, '0') : digits;
}

export function importFamilyMatches<T extends {
  id: string; isArchived: boolean; guardians: { phone?: string | null; phoneCountryCode?: string | null }[];
}>(original: T[], families: T[], number: string, country: string): T[] {
  if (guardianPhoneError(number, country)) return original;
  const matches = new Map(original.map(family => [family.id, family]));
  const key = phoneKey(number, country);
  for (const family of families) {
    if (!family.isArchived && family.guardians.some(guardian =>
      (guardian.phoneCountryCode || 'NG') === country && phoneKey(guardian.phone, country) === key
    )) matches.set(family.id, family);
  }
  return [...matches.values()];
}
