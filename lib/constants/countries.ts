import { getExampleNumber, type CountryCode as Region } from 'libphonenumber-js/min';
import examples from 'libphonenumber-js/mobile/examples';
import { parseContactNumber } from '../phone-number';

export interface CountryCode {
  name: string;
  code: string;
  dial: Region;
  flag: string;
}

export const COUNTRY_CODES: Record<string, CountryCode> = {
  NG: {
    name: 'Nigeria',
    code: '+234',
    dial: 'NG',
    flag: '🇳🇬',
  },
  US: {
    name: 'United States',
    code: '+1',
    dial: 'US',
    flag: '🇺🇸',
  },
  GB: {
    name: 'United Kingdom',
    code: '+44',
    dial: 'GB',
    flag: '🇬🇧',
  },
  CA: {
    name: 'Canada',
    code: '+1',
    dial: 'CA',
    flag: '🇨🇦',
  },
  AU: {
    name: 'Australia',
    code: '+61',
    dial: 'AU',
    flag: '🇦🇺',
  },
  KE: {
    name: 'Kenya',
    code: '+254',
    dial: 'KE',
    flag: '🇰🇪',
  },
  GH: {
    name: 'Ghana',
    code: '+233',
    dial: 'GH',
    flag: '🇬🇭',
  },
  ZA: {
    name: 'South Africa',
    code: '+27',
    dial: 'ZA',
    flag: '🇿🇦',
  },
  IN: {
    name: 'India',
    code: '+91',
    dial: 'IN',
    flag: '🇮🇳',
  },
  SG: {
    name: 'Singapore',
    code: '+65',
    dial: 'SG',
    flag: '🇸🇬',
  },
  AF: { name: 'Afghanistan', code: '+93', dial: 'AF', flag: '🇦🇫' },
  AL: { name: 'Albania', code: '+355', dial: 'AL', flag: '🇦🇱' },
  DZ: { name: 'Algeria', code: '+213', dial: 'DZ', flag: '🇩🇿' },
  AR: { name: 'Argentina', code: '+54', dial: 'AR', flag: '🇦🇷' },
  AT: { name: 'Austria', code: '+43', dial: 'AT', flag: '🇦🇹' },
  BD: { name: 'Bangladesh', code: '+880', dial: 'BD', flag: '🇧🇩' },
  BE: { name: 'Belgium', code: '+32', dial: 'BE', flag: '🇧🇪' },
  BR: { name: 'Brazil', code: '+55', dial: 'BR', flag: '🇧🇷' },
  BG: { name: 'Bulgaria', code: '+359', dial: 'BG', flag: '🇧🇬' },
  CL: { name: 'Chile', code: '+56', dial: 'CL', flag: '🇨🇱' },
  CN: { name: 'China', code: '+86', dial: 'CN', flag: '🇨🇳' },
  CO: { name: 'Colombia', code: '+57', dial: 'CO', flag: '🇨🇴' },
  CR: { name: 'Costa Rica', code: '+506', dial: 'CR', flag: '🇨🇷' },
  HR: { name: 'Croatia', code: '+385', dial: 'HR', flag: '🇭🇷' },
  CY: { name: 'Cyprus', code: '+357', dial: 'CY', flag: '🇨🇾' },
  CZ: { name: 'Czechia', code: '+420', dial: 'CZ', flag: '🇨🇿' },
  DK: { name: 'Denmark', code: '+45', dial: 'DK', flag: '🇩🇰' },
  EG: { name: 'Egypt', code: '+20', dial: 'EG', flag: '🇪🇬' },
  EE: { name: 'Estonia', code: '+372', dial: 'EE', flag: '🇪🇪' },
  FI: { name: 'Finland', code: '+358', dial: 'FI', flag: '🇫🇮' },
  FR: { name: 'France', code: '+33', dial: 'FR', flag: '🇫🇷' },
  DE: { name: 'Germany', code: '+49', dial: 'DE', flag: '🇩🇪' },
  GR: { name: 'Greece', code: '+30', dial: 'GR', flag: '🇬🇷' },
  HK: { name: 'Hong Kong', code: '+852', dial: 'HK', flag: '🇭🇰' },
  HU: { name: 'Hungary', code: '+36', dial: 'HU', flag: '🇭🇺' },
  IS: { name: 'Iceland', code: '+354', dial: 'IS', flag: '🇮🇸' },
  ID: { name: 'Indonesia', code: '+62', dial: 'ID', flag: '🇮🇩' },
  IR: { name: 'Iran', code: '+98', dial: 'IR', flag: '🇮🇷' },
  IQ: { name: 'Iraq', code: '+964', dial: 'IQ', flag: '🇮🇶' },
  IE: { name: 'Ireland', code: '+353', dial: 'IE', flag: '🇮🇪' },
  IL: { name: 'Israel', code: '+972', dial: 'IL', flag: '🇮🇱' },
  IT: { name: 'Italy', code: '+39', dial: 'IT', flag: '🇮🇹' },
  JP: { name: 'Japan', code: '+81', dial: 'JP', flag: '🇯🇵' },
  JO: { name: 'Jordan', code: '+962', dial: 'JO', flag: '🇯🇴' },
  KZ: { name: 'Kazakhstan', code: '+7', dial: 'KZ', flag: '🇰🇿' },
  KW: { name: 'Kuwait', code: '+965', dial: 'KW', flag: '🇰🇼' },
  LV: { name: 'Latvia', code: '+371', dial: 'LV', flag: '🇱🇻' },
  LB: { name: 'Lebanon', code: '+961', dial: 'LB', flag: '🇱🇧' },
  LT: { name: 'Lithuania', code: '+370', dial: 'LT', flag: '🇱🇹' },
  LU: { name: 'Luxembourg', code: '+352', dial: 'LU', flag: '🇱🇺' },
  MY: { name: 'Malaysia', code: '+60', dial: 'MY', flag: '🇲🇾' },
  MX: { name: 'Mexico', code: '+52', dial: 'MX', flag: '🇲🇽' },
  MA: { name: 'Morocco', code: '+212', dial: 'MA', flag: '🇲🇦' },
  NL: { name: 'Netherlands', code: '+31', dial: 'NL', flag: '🇳🇱' },
  NZ: { name: 'New Zealand', code: '+64', dial: 'NZ', flag: '🇳🇿' },
  NO: { name: 'Norway', code: '+47', dial: 'NO', flag: '🇳🇴' },
  PK: { name: 'Pakistan', code: '+92', dial: 'PK', flag: '🇵🇰' },
  PE: { name: 'Peru', code: '+51', dial: 'PE', flag: '🇵🇪' },
  PH: { name: 'Philippines', code: '+63', dial: 'PH', flag: '🇵🇭' },
  PL: { name: 'Poland', code: '+48', dial: 'PL', flag: '🇵🇱' },
  PT: { name: 'Portugal', code: '+351', dial: 'PT', flag: '🇵🇹' },
  QA: { name: 'Qatar', code: '+974', dial: 'QA', flag: '🇶🇦' },
  RO: { name: 'Romania', code: '+40', dial: 'RO', flag: '🇷🇴' },
  RU: { name: 'Russia', code: '+7', dial: 'RU', flag: '🇷🇺' },
  SA: { name: 'Saudi Arabia', code: '+966', dial: 'SA', flag: '🇸🇦' },
  RS: { name: 'Serbia', code: '+381', dial: 'RS', flag: '🇷🇸' },
  SK: { name: 'Slovakia', code: '+421', dial: 'SK', flag: '🇸🇰' },
  SI: { name: 'Slovenia', code: '+386', dial: 'SI', flag: '🇸🇮' },
  KR: { name: 'South Korea', code: '+82', dial: 'KR', flag: '🇰🇷' },
  ES: { name: 'Spain', code: '+34', dial: 'ES', flag: '🇪🇸' },
  LK: { name: 'Sri Lanka', code: '+94', dial: 'LK', flag: '🇱🇰' },
  SE: { name: 'Sweden', code: '+46', dial: 'SE', flag: '🇸🇪' },
  CH: { name: 'Switzerland', code: '+41', dial: 'CH', flag: '🇨🇭' },
  TW: { name: 'Taiwan', code: '+886', dial: 'TW', flag: '🇹🇼' },
  TH: { name: 'Thailand', code: '+66', dial: 'TH', flag: '🇹🇭' },
  TN: { name: 'Tunisia', code: '+216', dial: 'TN', flag: '🇹🇳' },
  TR: { name: 'Turkey', code: '+90', dial: 'TR', flag: '🇹🇷' },
  UA: { name: 'Ukraine', code: '+380', dial: 'UA', flag: '🇺🇦' },
  AE: { name: 'United Arab Emirates', code: '+971', dial: 'AE', flag: '🇦🇪' },
  UY: { name: 'Uruguay', code: '+598', dial: 'UY', flag: '🇺🇾' },
  VE: { name: 'Venezuela', code: '+58', dial: 'VE', flag: '🇻🇪' },
  VN: { name: 'Vietnam', code: '+84', dial: 'VN', flag: '🇻🇳' },
};

/**
 * Get country code object by country code
 */
export function getCountry(countryCode: string): CountryCode | undefined {
  return typeof countryCode === 'string' ? COUNTRY_CODES[countryCode.toUpperCase()] : undefined;
}

export function localPhoneExample(countryCode: string) {
  const country = getCountry(countryCode);
  if (!country) return '';
  const example = getExampleNumber(country.dial, examples);
  return example?.formatInternational().slice(country.code.length).trim() || '';
}

export function validatePhoneNumber(phoneNumber: string, countryCode: string) {
  const country = getCountry(countryCode);
  if (!country) return { valid: false, message: 'Select the phone country.' };
  const parsed = parseContactNumber(phoneNumber, country.dial);
  if (parsed) return { valid: true, message: '', international: parsed.formatInternational() };
  const example = localPhoneExample(countryCode);
  return {
    valid: false,
    message: example
      ? `Enter a valid phone number for ${country.name}, such as ${example}. ${country.code} is already selected.`
      : `Enter a valid phone number for ${country.name}.`,
  };
}

export function formatPhoneNumberForDisplay(phoneNumber: string, countryCode: string): string {
  return parseContactNumber(phoneNumber, countryCode)?.formatInternational() || phoneNumber;
}

/**
 * Get sorted list of countries for dropdown
 */
export function getSortedCountries(): [string, CountryCode][] {
  // Put Nigeria first, then sort rest alphabetically
  const entries = Object.entries(COUNTRY_CODES);
  const ngEntry = entries.find(([code]) => code === 'NG');
  const otherEntries = entries.filter(([code]) => code !== 'NG').sort((a, b) => a[1].name.localeCompare(b[1].name));

  return ngEntry ? [ngEntry, ...otherEntries] : otherEntries;
}
