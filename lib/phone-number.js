// Shared by the CMS and the read-only household preview, which runs in plain Node.
const { getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString } = require('libphonenumber-js/min');

/**
 * Parse the whole field. Never extract a number from prose, silently truncate
 * extra digits or apply the selected calling code twice.
 * @param {string | null | undefined} input
 * @param {string | null} [country]
 * @returns {import('libphonenumber-js').PhoneNumber | null}
 */
function parseContactNumber(input, country = 'NG') {
  if (typeof input !== 'string' || (country != null && typeof country !== 'string')) return null;
  const region = (country || 'NG').toUpperCase();
  if (!isSupportedCountry(region)) return null;
  const digits = input.replace(/[\s().-]/g, '');
  if (!/^\+?\d{1,15}$/.test(digits)) return null;
  const callingCode = getCountryCallingCode(region);
  if (digits.startsWith('+') && !digits.startsWith('+' + callingCode)) return null;
  const parsed = parsePhoneNumberFromString(digits, { defaultCountry: region, extract: false });
  if (!parsed || parsed.countryCallingCode !== callingCode || !parsed.isValid()) return null;
  // Keep the academy's ten-digit Nigerian national number rule.
  if (region === 'NG' && parsed.nationalNumber.length !== 10) return null;
  return parsed;
}

/** @param {string | null | undefined} input @param {string | null} [country] */
function phoneKey(input, country) {
  // phoneNormalized has always been digits only. Include the calling code on new writes.
  return parseContactNumber(input, country)?.number.slice(1) || '';
}

module.exports = { parseContactNumber, phoneKey };
