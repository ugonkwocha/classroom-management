'use client';

import { useId, useState } from 'react';
import { getSortedCountries, localPhoneExample, validatePhoneNumber } from '@/lib/constants/countries';

interface PhoneInputProps {
  label: string;
  value: string;
  countryCode: string;
  onCountryCodeChange: (code: string) => void;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  required?: boolean;
  className?: string;
}

export function PhoneInput({
  label,
  value,
  countryCode,
  onCountryCodeChange,
  onChange,
  error,
  placeholder,
  required = false,
  className = '',
}: PhoneInputProps) {
  const countries = getSortedCountries();
  const [touched, setTouched] = useState(false);

  const id = useId();
  const validation = value.trim() ? validatePhoneNumber(value, countryCode) : null;
  const message = validation?.message ?? (required ? `${label} is required.` : '');
  const displayError = error || (touched ? message : '');
  const hint = validation?.international
    ? `International number ${validation.international}`
    : 'The selected country code is added automatically.';

  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-2">
        {label} {required && <span aria-hidden="true" className="text-red-600">*</span>}
      </label>

      <div className="flex flex-col gap-2 sm:flex-row">
        {/* Country Code Dropdown */}
        <div className="min-w-0 sm:max-w-[48%]">
          <select
            aria-label={`${label} country`}
            value={countryCode}
            onChange={(e) => onCountryCodeChange(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500 bg-white text-sm"
          >
            {countries.map(([code, country]) => (
              <option key={code} value={code}>
                {country.flag} {country.name} ({country.code})
              </option>
            ))}
          </select>
        </div>

        {/* Phone Number Input */}
        <div className="min-w-0 flex-1">
          <input
            id={id}
            type="tel"
            required={required}
            aria-invalid={Boolean(displayError)}
            aria-describedby={`${id}-feedback`}
            ref={input => { input?.setCustomValidity(required ? message : ''); }}
            onInvalid={() => setTouched(true)}
            value={value}
            onChange={event => onChange(event.target.value)}
            onBlur={() => setTouched(true)}
            placeholder={placeholder || localPhoneExample(countryCode)}
            className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 transition-colors ${
              displayError
                ? 'border-red-500 focus:ring-red-500'
                : 'border-gray-300 focus:ring-purple-500'
            }`}
          />
        </div>
      </div>

      {displayError ? (
        <p id={`${id}-feedback`} role="alert" className="mt-1 text-xs text-red-600">{displayError}</p>
      ) : (
        <p id={`${id}-feedback`} className="mt-1 text-xs text-slate-600">{hint}</p>
      )}
    </div>
  );
}
