import { describe, expect, it } from 'vitest';
import { getSortedCountries, localPhoneExample, validatePhoneNumber, formatPhoneNumberForDisplay } from '@/lib/constants/countries';
import { parseContactNumber, phoneKey } from '@/lib/phone-number';
import { guardianForSave } from '@/lib/family-server';
import { phoneVariants } from '@/lib/guardian-phone';
import { previewFamilies } from '@/scripts/backfill-families';

describe('phone entry with a selected country', () => {
  it.each(['8000000009', '08000000009', '2348000000009', '+234 800 000 0009', '800-000-0009'])(
    'uses the selected calling code exactly once for %s', phone => {
      const saved = guardianForSave({ phone, phoneCountryCode: 'NG' });
      expect(saved.phone).toBe(phone);
      expect(saved.phoneNormalized).toBe('2348000000009');
      expect(parseContactNumber(phone, 'NG')?.number).toBe('+2348000000009');
      expect(formatPhoneNumberForDisplay(phone, 'NG')).toBe('+234 800 000 0009');
      expect(phoneVariants(phone, 'NG').sort()).toEqual(['08000000009', '2348000000009', '8000000009']);
    }
  );

  it.each(['0800000000', '800000000', '80000000001', '2342348000000009', '+1 416 555 0100', 'x8000000009'])(
    'rejects an invalid or mismatched number %s', phone => {
      expect(validatePhoneNumber(phone, 'NG').valid).toBe(false);
      expect(phoneKey(phone, 'NG')).toBe('');
      expect(formatPhoneNumberForDisplay(phone, 'NG')).toBe(phone);
    }
  );

  it('accepts the local example for every country in the selector', () => {
    for (const [code, country] of getSortedCountries()) {
      const local = localPhoneExample(code);
      expect(local, code).toBeTruthy();
      expect(local.startsWith('+'), code).toBe(false);
      const parsed = parseContactNumber(local, code);
      expect(parsed?.number, code).toBe(country.code + local.replace(/\D/g, ''));
      expect(validatePhoneNumber(local, code).valid, code).toBe(true);
      expect(phoneKey(parsed?.formatNational(), code), code).toBe(phoneKey(local, code));
    }
  });

  it('respects national numbering rules including significant leading zeros', () => {
    expect(phoneVariants('+44 20 7946 0000')).toContain('02079460000');
    expect(phoneKey('020 7946 0000', 'GB')).toBe('442079460000');
    expect(phoneKey('20 7946 0000', 'GB')).toBe('442079460000');
    expect(phoneKey('06 1234 5678', 'IT')).toBe('390612345678');
    expect(phoneKey('(416) 555-0100', 'CA')).toBe('14165550100');
  });

  it('detects a shared number in the read-only review without exposing it', () => {
    const report = previewFamilies([], [
      { id: 'x', familyId: 'a', phone: '8000000009', phoneCountryCode: 'NG' },
      { id: 'y', familyId: 'b', phone: '+234 800 000 0009', phoneCountryCode: 'NG' },
    ], []);
    expect(report.issues).toContainEqual({ type: 'shared_phone', familyIds: ['a', 'b'], recordIds: ['x', 'y'] });
    expect(JSON.stringify(report)).not.toContain('8000');
  });
});
